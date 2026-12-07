package com.owlcommander.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.graphics.ImageFormat;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.lang.ref.WeakReference;
import java.nio.ByteBuffer;
import java.util.Arrays;

/**
 * Full-screen 60fps Android Camera2 live QR scanner overlay mounted directly over
 * the active NSH Activity. Feeds Camera2 ImageReader YUV_420_888 Y-plane (luma)
 * directly to Rust `rqrr::PreparedImage::prepare_from_greyscale` every ~120ms for
 * WeChat-style instant auto-decode with zero shutter tap.
 */
public final class QrScannerOverlay {
    private static final int REQ_CAMERA_PERMISSION = 0x4F51;
    private static final long DECODE_INTERVAL_MS = 120L;

    private static final Object LOCK = new Object();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static volatile String state = "idle";
    private static volatile String decodedText = "";
    private static volatile String lastError = "";
    private static volatile boolean torchOn = false;
    private static volatile long lastDecodeMs = 0L;
    private static volatile int analyzedFrames = 0;
    private static volatile float focusRingX = -1f;
    private static volatile float focusRingY = -1f;
    private static volatile long focusRingUntilMs = 0L;

    private static WeakReference<Activity> activeActivityRef = new WeakReference<>(null);
    private static FrameLayout overlayRoot;
    private static TextureView previewView;
    private static TextView torchBtn;
    private static HandlerThread cameraThread;
    private static Handler cameraHandler;
    private static CameraDevice cameraDevice;
    private static CameraCaptureSession captureSession;
    private static CaptureRequest.Builder previewRequestBuilder;
    private static ImageReader imageReader;
    private static Surface previewSurface;
    private static byte[] reusableYBuffer;
    private static Size chosenPreviewSize = new Size(1280, 720);
    private static Size chosenAnalysisSize = new Size(1280, 720);
    private static int sensorOrientation = 90;
    private static String chosenCameraId = null;

    /** Implemented in Rust `owl-android-native` and bound via JNI RegisterNatives. */
    public static native String decodeQrYPlane(
            byte[] yData, int width, int height, int rowStride, int pixelStride);

    private QrScannerOverlay() {}

    public static boolean start(final Activity activity) {
        if (activity == null) {
            setTerminalState("error", "", "no active foreground Activity");
            return false;
        }
        if (Build.VERSION.SDK_INT >= 23) {
            if (activity.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                synchronized (LOCK) {
                    state = "needs_permission";
                    decodedText = "";
                    lastError = "camera_permission_required";
                }
                MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            activity.requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERMISSION);
                        } catch (Throwable t) {
                            setTerminalState("error", "", "requestPermissions failed: " + t.getMessage());
                        }
                    }
                });
                return false;
            }
        }

        synchronized (LOCK) {
            state = "scanning";
            decodedText = "";
            lastError = "";
            torchOn = false;
            lastDecodeMs = 0L;
            analyzedFrames = 0;
            focusRingUntilMs = 0L;
            activeActivityRef = new WeakReference<>(activity);
        }

        MAIN.post(new Runnable() {
            @Override
            public void run() {
                mountOverlayOnUiThread(activity);
            }
        });
        return true;
    }

    public static void stop() {
        synchronized (LOCK) {
            if ("scanning".equals(state)) {
                state = "cancelled";
            }
        }
        closeCameraResources();
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                removeOverlayOnUiThread();
            }
        });
    }

    public static String pollStateJson() {
        String s;
        String t;
        String e;
        synchronized (LOCK) {
            s = state;
            t = decodedText;
            e = lastError;
        }
        return "{\"state\":\"" + escapeJson(s)
                + "\",\"text\":\"" + escapeJson(t)
                + "\",\"error\":\"" + escapeJson(e) + "\"}";
    }

    private static void setTerminalState(String nextState, String text, String error) {
        synchronized (LOCK) {
            state = nextState;
            decodedText = text == null ? "" : text;
            lastError = error == null ? "" : error;
        }
    }

    private static String escapeJson(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(raw.length() + 16);
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '"': sb.append("\\\""); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        return sb.toString();
    }

    private static int dp(Context ctx, float dp) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, dp, ctx.getResources().getDisplayMetrics()));
    }

    private static int statusBarHeight(Context ctx) {
        int resId = ctx.getResources().getIdentifier("status_bar_height", "dimen", "android");
        if (resId > 0) {
            return ctx.getResources().getDimensionPixelSize(resId);
        }
        return dp(ctx, 28);
    }

    private static void mountOverlayOnUiThread(final Activity activity) {
        removeOverlayOnUiThread();
        closeCameraResources();

        View content = activity.findViewById(android.R.id.content);
        if (!(content instanceof ViewGroup)) {
            View decor = activity.getWindow() != null ? activity.getWindow().getDecorView() : null;
            if (decor instanceof ViewGroup) {
                content = decor;
            } else {
                setTerminalState("error", "", "no ViewGroup available for scanner overlay");
                return;
            }
        }
        ViewGroup host = (ViewGroup) content;

        FrameLayout root = new FrameLayout(activity);
        root.setBackgroundColor(Color.BLACK);
        root.setClickable(true);
        root.setFocusable(true);
        root.setFocusableInTouchMode(true);
        root.setOnKeyListener(new View.OnKeyListener() {
            @Override
            public boolean onKey(View v, int keyCode, KeyEvent event) {
                if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                    stop();
                    return true;
                }
                return false;
            }
        });

        TextureView tv = new TextureView(activity);
        root.addView(tv, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        ViewfinderOverlayView vf = new ViewfinderOverlayView(activity);
        root.addView(vf, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Top translucent header bar with Title + Torch + Close
        LinearLayout topBar = new LinearLayout(activity);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int topPad = statusBarHeight(activity) + dp(activity, 12);
        int sidePad = dp(activity, 16);
        topBar.setPadding(sidePad, topPad, sidePad, dp(activity, 12));
        topBar.setBackgroundColor(0x66000000);

        TextView title = new TextView(activity);
        title.setText("扫一扫 · 自动识别配对");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setTypeface(null, android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        topBar.addView(title, titleLp);

        TextView torch = makePillButton(activity, "手电筒", 0x38FFFFFF);
        torch.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                toggleTorch();
            }
        });
        LinearLayout.LayoutParams torchLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        torchLp.rightMargin = dp(activity, 8);
        topBar.addView(torch, torchLp);
        torchBtn = torch;

        TextView close = makePillButton(activity, "✕ 关闭", 0x52FFFFFF);
        close.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                stop();
            }
        });
        topBar.addView(close);

        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        root.addView(topBar, topLp);

        host.addView(root, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.requestFocus();

        overlayRoot = root;
        previewView = tv;

        // Tap anywhere on the live preview to trigger manual autofocus (great for close-up LCD screens)
        tv.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (event.getAction() == MotionEvent.ACTION_DOWN) {
                    triggerManualFocus(event.getX(), event.getY());
                    return true;
                }
                return false;
            }
        });

        tv.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
                openCamera(activity, width, height);
            }

            @Override
            public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
                configurePreviewTransform(activity, width, height);
            }

            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
                closeCameraResources();
                return true;
            }

            @Override
            public void onSurfaceTextureUpdated(SurfaceTexture surface) {
                // Preview frames render directly on GPU at 60fps
            }
        });
        if (tv.isAvailable()) {
            openCamera(activity, tv.getWidth(), tv.getHeight());
        }
    }

    private static TextView makePillButton(Context ctx, String label, int bgColor) {
        TextView btn = new TextView(ctx);
        btn.setText(label);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        btn.setPadding(dp(ctx, 12), dp(ctx, 6), dp(ctx, 12), dp(ctx, 6));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(ctx, 8));
        btn.setBackground(bg);
        return btn;
    }

    private static void removeOverlayOnUiThread() {
        FrameLayout root = overlayRoot;
        overlayRoot = null;
        previewView = null;
        torchBtn = null;
        if (root != null && root.getParent() instanceof ViewGroup) {
            ((ViewGroup) root.getParent()).removeView(root);
        }
    }

    private static void toggleTorch() {
        final boolean next = !torchOn;
        torchOn = next;
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                if (torchBtn != null) {
                    torchBtn.setText(next ? "手电筒 开" : "手电筒");
                    GradientDrawable bg = new GradientDrawable();
                    bg.setColor(next ? 0xCC165DFF : 0x38FFFFFF);
                    bg.setCornerRadius(dp(torchBtn.getContext(), 8));
                    torchBtn.setBackground(bg);
                }
            }
        });
        Handler h = cameraHandler;
        if (h != null) {
            h.post(new Runnable() {
                @Override
                public void run() {
                    applyPreviewRequest();
                }
            });
        }
    }

    private static void openCamera(final Activity activity, final int viewW, final int viewH) {
        if (!"scanning".equals(state)) return;

        HandlerThread thread = new HandlerThread("owl-qr-cam");
        thread.start();
        cameraThread = thread;
        final Handler handler = new Handler(thread.getLooper());
        cameraHandler = handler;

        try {
            CameraManager cm = (CameraManager) activity.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                failAndClose("CameraManager unavailable");
                return;
            }
            String camId = pickBackCamera(cm);
            if (camId == null) {
                failAndClose("No camera found on device");
                return;
            }
            chosenCameraId = camId;
            CameraCharacteristics chars = cm.getCameraCharacteristics(camId);
            Integer orient = chars.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensorOrientation = orient != null ? orient : 90;
            StreamConfigurationMap map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if (map != null) {
                Size[] previewChoices = map.getOutputSizes(SurfaceTexture.class);
                chosenPreviewSize = chooseBestSize(previewChoices, 1280, 720, 1920 * 1080);
                Size[] yuvChoices = map.getOutputSizes(ImageFormat.YUV_420_888);
                chosenAnalysisSize = chooseAnalysisSize(yuvChoices);
            }
            MAIN.post(new Runnable() {
                @Override
                public void run() {
                    configurePreviewTransform(activity, viewW, viewH);
                }
            });

            cm.openCamera(camId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice camera) {
                    if (!"scanning".equals(state)) {
                        camera.close();
                        return;
                    }
                    cameraDevice = camera;
                    startPreviewAndAnalysis(camera);
                }

                @Override
                public void onDisconnected(CameraDevice camera) {
                    camera.close();
                    cameraDevice = null;
                }

                @Override
                public void onError(CameraDevice camera, int error) {
                    camera.close();
                    cameraDevice = null;
                    failAndClose("Camera2 open error code " + error);
                }
            }, handler);
        } catch (SecurityException se) {
            failAndClose("CAMERA permission denied");
        } catch (Throwable t) {
            failAndClose("Camera2 open failed: " + t.getMessage());
        }
    }

    private static String pickBackCamera(CameraManager cm) throws CameraAccessException {
        String fallback = null;
        for (String id : cm.getCameraIdList()) {
            if (fallback == null) fallback = id;
            CameraCharacteristics c = cm.getCameraCharacteristics(id);
            Integer facing = c.get(CameraCharacteristics.LENS_FACING);
            if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                return id;
            }
        }
        return fallback;
    }

    /**
     * Prefers crisp 1280x720..1280x960 (width in 960..1440) YUV_420_888 frames so dense
     * OwlPeer QR codes photographed off an LCD monitor have plenty of pixels per module.
     */
    private static Size chooseAnalysisSize(Size[] choices) {
        if (choices == null || choices.length == 0) {
            return new Size(1280, 720);
        }
        Size bestPreferred = null;
        long bestPreferredScore = Long.MAX_VALUE;
        for (Size s : choices) {
            int w = s.getWidth();
            int h = s.getHeight();
            if (w >= 960 && w <= 1440 && h >= 720 && h <= 1080) {
                long dw = Math.abs(w - 1280);
                long dh = Math.abs(h - 720);
                long score = dw * dw + dh * dh;
                if (score < bestPreferredScore) {
                    bestPreferredScore = score;
                    bestPreferred = s;
                }
            }
        }
        if (bestPreferred != null) {
            return bestPreferred;
        }
        return chooseBestSize(choices, 1280, 720, 1920 * 1080);
    }

    private static Size chooseBestSize(Size[] choices, int targetW, int targetH, int maxArea) {
        if (choices == null || choices.length == 0) {
            return new Size(targetW, targetH);
        }
        Size best = null;
        long bestScore = Long.MAX_VALUE;
        for (Size s : choices) {
            int area = s.getWidth() * s.getHeight();
            if (area > maxArea || s.getWidth() < 320 || s.getHeight() < 240) continue;
            long dw = Math.abs(s.getWidth() - targetW);
            long dh = Math.abs(s.getHeight() - targetH);
            long score = dw * dw + dh * dh;
            if (score < bestScore) {
                bestScore = score;
                best = s;
            }
        }
        return best != null ? best : choices[choices.length - 1];
    }

    private static void configurePreviewTransform(Activity activity, int viewW, int viewH) {
        TextureView tv = previewView;
        if (tv == null || viewW <= 0 || viewH <= 0) return;

        int rotation = 0;
        try {
            if (activity.getWindowManager() != null && activity.getWindowManager().getDefaultDisplay() != null) {
                rotation = activity.getWindowManager().getDefaultDisplay().getRotation();
            }
        } catch (Throwable ignored) {}

        Matrix matrix = new Matrix();
        RectF viewRect = new RectF(0, 0, viewW, viewH);
        float centerX = viewRect.centerX();
        float centerY = viewRect.centerY();

        boolean rotated90 = (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270);
        // Camera2 preview buffer is typically landscape (width > height); swap for portrait TextureView
        float bufW = rotated90 ? chosenPreviewSize.getWidth() : chosenPreviewSize.getHeight();
        float bufH = rotated90 ? chosenPreviewSize.getHeight() : chosenPreviewSize.getWidth();
        float scaleX = viewW / bufW;
        float scaleY = viewH / bufH;
        float fillScale = Math.max(scaleX, scaleY);

        if (rotated90) {
            RectF bufferRect = new RectF(0, 0, chosenPreviewSize.getHeight(), chosenPreviewSize.getWidth());
            bufferRect.offset(centerX - bufferRect.centerX(), centerY - bufferRect.centerY());
            matrix.setRectToRect(viewRect, bufferRect, Matrix.ScaleToFit.FILL);
            float scale = Math.max((float) viewH / chosenPreviewSize.getHeight(), (float) viewW / chosenPreviewSize.getWidth());
            matrix.postScale(scale, scale, centerX, centerY);
            matrix.postRotate(90 * (rotation - 2), centerX, centerY);
        } else {
            // Center-crop preview smoothly in portrait without distortion
            matrix.setScale((bufW * fillScale) / viewW, (bufH * fillScale) / viewH, centerX, centerY);
            if (rotation == Surface.ROTATION_180) {
                matrix.postRotate(180, centerX, centerY);
            }
        }
        tv.setTransform(matrix);
    }

    @SuppressWarnings("deprecation")
    private static void startPreviewAndAnalysis(final CameraDevice camera) {
        TextureView tv = previewView;
        Handler handler = cameraHandler;
        if (tv == null || handler == null || !tv.isAvailable()) {
            failAndClose("Preview surface unavailable");
            return;
        }
        SurfaceTexture st = tv.getSurfaceTexture();
        if (st == null) {
            failAndClose("SurfaceTexture null");
            return;
        }
        st.setDefaultBufferSize(chosenPreviewSize.getWidth(), chosenPreviewSize.getHeight());
        Surface pSurface = new Surface(st);
        previewSurface = pSurface;

        ImageReader reader = ImageReader.newInstance(
                chosenAnalysisSize.getWidth(),
                chosenAnalysisSize.getHeight(),
                ImageFormat.YUV_420_888,
                2);
        imageReader = reader;
        reader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
            @Override
            public void onImageAvailable(ImageReader r) {
                Image img = null;
                try {
                    img = r.acquireLatestImage();
                    if (img == null || !"scanning".equals(state)) return;
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastDecodeMs < DECODE_INTERVAL_MS) return;
                    lastDecodeMs = now;

                    Image.Plane[] planes = img.getPlanes();
                    if (planes == null || planes.length == 0) return;
                    Image.Plane yPlane = planes[0];
                    ByteBuffer yBuf = yPlane.getBuffer();
                    int rowStride = yPlane.getRowStride();
                    int pixelStride = yPlane.getPixelStride();
                    int w = img.getWidth();
                    int h = img.getHeight();
                    int needed = yBuf.remaining();
                    if (needed <= 0) return;

                    if (reusableYBuffer == null || reusableYBuffer.length < needed) {
                        reusableYBuffer = new byte[needed];
                    }
                    yBuf.get(reusableYBuffer, 0, needed);
                    analyzedFrames += 1;

                    String decoded = decodeQrYPlane(reusableYBuffer, w, h, rowStride, pixelStride);
                    if (decoded != null && !decoded.isEmpty()) {
                        setTerminalState("decoded", decoded, "");
                        closeCameraResources();
                        MAIN.post(new Runnable() {
                            @Override
                            public void run() {
                                removeOverlayOnUiThread();
                            }
                        });
                    }
                } catch (UnsatisfiedLinkError ule) {
                    failAndClose("原生扫码引擎未链接 (UnsatisfiedLinkError): " + ule.getMessage());
                } catch (Throwable frameErr) {
                    synchronized (LOCK) {
                        lastError = "frame decode err: " + frameErr.getClass().getSimpleName() + ": " + frameErr.getMessage();
                    }
                } finally {
                    if (img != null) {
                        try {
                            img.close();
                        } catch (Throwable ignored) {}
                    }
                }
            }
        }, handler);

        try {
            CaptureRequest.Builder builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            builder.addTarget(pSurface);
            builder.addTarget(reader.getSurface());
            previewRequestBuilder = builder;

            camera.createCaptureSession(
                    Arrays.asList(pSurface, reader.getSurface()),
                    new CameraCaptureSession.StateCallback() {
                        @Override
                        public void onConfigured(CameraCaptureSession session) {
                            if (!"scanning".equals(state) || cameraDevice == null) {
                                try {
                                    session.close();
                                } catch (Throwable ignored) {}
                                return;
                            }
                            captureSession = session;
                            applyPreviewRequest();
                        }

                        @Override
                        public void onConfigureFailed(CameraCaptureSession session) {
                            failAndClose("Camera2 capture session configure failed");
                        }
                    },
                    handler);
        } catch (Throwable t) {
            failAndClose("startPreviewAndAnalysis failed: " + t.getMessage());
        }
    }

    private static void triggerManualFocus(float tapX, float tapY) {
        focusRingX = tapX;
        focusRingY = tapY;
        focusRingUntilMs = SystemClock.uptimeMillis() + 750L;

        final Handler handler = cameraHandler;
        if (handler == null) return;
        handler.post(new Runnable() {
            @Override
            public void run() {
                CameraCaptureSession session = captureSession;
                CaptureRequest.Builder builder = previewRequestBuilder;
                if (session == null || builder == null) return;
                try {
                    builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO);
                    builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START);
                    session.capture(builder.build(), null, handler);
                    builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE);
                    handler.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            if ("scanning".equals(state)) {
                                applyPreviewRequest();
                            }
                        }
                    }, 650L);
                } catch (Throwable ignored) {
                    applyPreviewRequest();
                }
            }
        });
    }

    private static void applyPreviewRequest() {
        CameraCaptureSession session = captureSession;
        CaptureRequest.Builder builder = previewRequestBuilder;
        Handler handler = cameraHandler;
        if (session == null || builder == null) return;
        try {
            builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE);
            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            builder.set(
                    CaptureRequest.FLASH_MODE,
                    torchOn ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF);
            session.setRepeatingRequest(builder.build(), null, handler);
        } catch (Throwable ignored) {}
    }

    private static void failAndClose(String msg) {
        setTerminalState("error", "", msg);
        closeCameraResources();
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                removeOverlayOnUiThread();
            }
        });
    }

    private static void closeCameraResources() {
        CameraCaptureSession s = captureSession;
        captureSession = null;
        if (s != null) {
            try { s.stopRepeating(); } catch (Throwable ignored) {}
            try { s.close(); } catch (Throwable ignored) {}
        }
        CameraDevice d = cameraDevice;
        cameraDevice = null;
        if (d != null) {
            try { d.close(); } catch (Throwable ignored) {}
        }
        ImageReader r = imageReader;
        imageReader = null;
        if (r != null) {
            try { r.close(); } catch (Throwable ignored) {}
        }
        Surface ps = previewSurface;
        previewSurface = null;
        if (ps != null) {
            try { ps.release(); } catch (Throwable ignored) {}
        }
        previewRequestBuilder = null;
        HandlerThread t = cameraThread;
        cameraThread = null;
        cameraHandler = null;
        if (t != null) {
            try { t.quitSafely(); } catch (Throwable ignored) {}
        }
        reusableYBuffer = null;
    }

    /** Custom 60fps Canvas viewfinder with dimmed mask, corner brackets, and animated scan line. */
    private static final class ViewfinderOverlayView extends View {
        private final Paint maskPaint = new Paint();
        private final Paint clearPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint cornerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint laserPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final long startMs = SystemClock.uptimeMillis();

        ViewfinderOverlayView(Context ctx) {
            super(ctx);
            setLayerType(LAYER_TYPE_SOFTWARE, null);
            maskPaint.setColor(0x99000000);
            clearPaint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));

            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setColor(0x55FFFFFF);
            borderPaint.setStrokeWidth(dp(ctx, 1));

            cornerPaint.setStyle(Paint.Style.STROKE);
            cornerPaint.setColor(0xFF3B82F6);
            cornerPaint.setStrokeWidth(dp(ctx, 3.5f));
            cornerPaint.setStrokeCap(Paint.Cap.ROUND);

            laserPaint.setColor(0xE060A5FA);
            laserPaint.setStrokeWidth(dp(ctx, 2.5f));
            laserPaint.setStrokeCap(Paint.Cap.ROUND);

            textPaint.setColor(0xE6FFFFFF);
            textPaint.setTextSize(TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_SP, 13.5f, ctx.getResources().getDisplayMetrics()));
            textPaint.setTextAlign(Paint.Align.CENTER);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            int w = getWidth();
            int h = getHeight();
            if (w <= 0 || h <= 0) return;

            float box = Math.min(w, h) * 0.66f;
            float left = (w - box) * 0.5f;
            float top = (h - box) * 0.45f;
            float right = left + box;
            float bottom = top + box;
            float cornerR = dp(getContext(), 10);
            float arm = dp(getContext(), 24);

            canvas.drawRect(0, 0, w, h, maskPaint);
            RectF cutout = new RectF(left, top, right, bottom);
            canvas.drawRoundRect(cutout, cornerR, cornerR, clearPaint);
            canvas.drawRoundRect(cutout, cornerR, cornerR, borderPaint);

            // 4 crisp corner brackets
            canvas.drawLine(left, top + arm, left, top, cornerPaint);
            canvas.drawLine(left, top, left + arm, top, cornerPaint);

            canvas.drawLine(right - arm, top, right, top, cornerPaint);
            canvas.drawLine(right, top, right, top + arm, cornerPaint);

            canvas.drawLine(left, bottom - arm, left, bottom, cornerPaint);
            canvas.drawLine(left, bottom, left + arm, bottom, cornerPaint);

            canvas.drawLine(right - arm, bottom, right, bottom, cornerPaint);
            canvas.drawLine(right, bottom, right, bottom - arm, cornerPaint);

            // Smooth 2.0s sweeping laser scan line
            float phase = ((SystemClock.uptimeMillis() - startMs) % 2000L) / 2000f;
            float y = top + dp(getContext(), 12) + phase * (box - dp(getContext(), 24));
            canvas.drawLine(left + dp(getContext(), 14), y, right - dp(getContext(), 14), y, laserPaint);

            canvas.drawText("将电脑端二维码放入框内，自动识别配对", w * 0.5f, bottom + dp(getContext(), 32), textPaint);

            Paint subPaint = new Paint(textPaint);
            subPaint.setColor(0xB3CBD5E1);
            subPaint.setTextSize(TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_SP, 11.5f, getContext().getResources().getDisplayMetrics()));
            String resLabel = chosenAnalysisSize.getWidth() + "×" + chosenAnalysisSize.getHeight();
            String subText = analyzedFrames > 0
                    ? "实时识别中 · " + resLabel + " · 点击画面手动对焦"
                    : "正在初始化相机 · " + resLabel + " · 点击画面手动对焦";
            canvas.drawText(subText, w * 0.5f, bottom + dp(getContext(), 54), subPaint);

            // Brief tap-to-focus visual ring
            long nowMs = SystemClock.uptimeMillis();
            if (focusRingX >= 0f && focusRingY >= 0f && nowMs < focusRingUntilMs) {
                Paint focusPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
                focusPaint.setStyle(Paint.Style.STROKE);
                focusPaint.setColor(0xEE60A5FA);
                focusPaint.setStrokeWidth(dp(getContext(), 2));
                canvas.drawCircle(focusRingX, focusRingY, dp(getContext(), 26), focusPaint);
            }

            if ("scanning".equals(state)) {
                postInvalidateOnAnimation();
            }
        }
    }
}
