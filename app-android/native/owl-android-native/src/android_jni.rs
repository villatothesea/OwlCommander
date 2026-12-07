#![cfg(target_os = "android")]

use jni::objects::{JByteArray, JClass, JObject, JString, JValue};
use jni::sys::{jint, jstring};
use jni::{AttachGuard, JNIEnv, JavaVM, NativeMethod};
use serde_json::{Value, json};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

static APK_DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static APK_DL_RECEIVED: AtomicU64 = AtomicU64::new(0);
static APK_DL_TOTAL: AtomicU64 = AtomicU64::new(0);
const MAX_APK_DOWNLOAD_BYTES: u64 = 256 * 1024 * 1024;
const APK_CONNECT_TIMEOUT_MS: i32 = 6_000;
const APK_READ_TIMEOUT_MS: i32 = 15_000;

fn apk_dl_mirror_slot() -> &'static Mutex<String> {
    static SLOT: OnceLock<Mutex<String>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(String::new()))
}

fn set_apk_dl_mirror(name: &str) {
    if let Ok(mut g) = apk_dl_mirror_slot().lock() {
        *g = name.to_string();
    }
}

fn get_apk_dl_mirror() -> String {
    apk_dl_mirror_slot()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;
const FLAG_ACTIVITY_CLEAR_TASK: i32 = 0x0000_8000;
const FLAG_GRANT_READ_URI_PERMISSION: i32 = 0x0000_0001;
const FLAG_UPDATE_CURRENT: i32 = 0x0800_0000;
const FLAG_IMMUTABLE: i32 = 0x0400_0000;
const ALARM_RTC: i32 = 1;
const SCREEN_ORIENTATION_UNSPECIFIED: i32 = -1;
const SCREEN_ORIENTATION_SENSOR_LANDSCAPE: i32 = 6;
const SCREEN_ORIENTATION_SENSOR_PORTRAIT: i32 = 7;
const MODE_READ_ONLY: i32 = 0x1000_0000;
const RENDER_MODE_FOR_DISPLAY: i32 = 1;
const MAX_STAGE_OPEN_BYTES: u64 = 512 * 1024 * 1024;

struct AndroidCtx {
    vm: JavaVM,
    context_raw: jni::sys::jobject,
}

fn get_android_ctx() -> Result<AndroidCtx, String> {
    let ctx = ndk_context::android_context();
    let vm_ptr = ctx.vm();
    let ctx_ptr = ctx.context();
    if vm_ptr.is_null() || ctx_ptr.is_null() {
        return Err("ndk_context is not initialized".into());
    }
    // SAFETY: NSH initializes ndk_context once for the process lifetime with
    // a valid JavaVM pointer and a global ref to the Application Context.
    let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
        .map_err(|e| format!("JavaVM::from_raw failed: {e}"))?;
    Ok(AndroidCtx {
        vm,
        context_raw: ctx_ptr.cast(),
    })
}

fn with_jni<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>) -> Result<T, String>,
{
    let actx = get_android_ctx()?;
    let mut env: AttachGuard<'_> = actx
        .vm
        .attach_current_thread()
        .map_err(|e| format!("attach_current_thread failed: {e}"))?;
    // SAFETY: `context_raw` is a process-lifetime GlobalRef managed by NSH.
    // JObject::from_raw creates a non-owning reference wrapper in jni 0.21.
    let context = unsafe { JObject::from_raw(actx.context_raw) };
    let result = f(&mut env, &context);
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    result
}

fn take_java_exception(env: &mut JNIEnv<'_>, fallback: &str) -> String {
    if !env.exception_check().unwrap_or(false) {
        return fallback.to_string();
    }
    let desc = env
        .exception_occurred()
        .ok()
        .and_then(|exc| {
            let _ = env.exception_clear();
            env.call_method(&exc, "toString", "()Ljava/lang/String;", &[])
                .ok()
                .and_then(|v| v.l().ok())
                .and_then(|s| {
                    let js = JString::from(s);
                    env.get_string(&js).ok().map(|v| v.to_string_lossy().into_owned())
                })
        })
        .unwrap_or_else(|| {
            let _ = env.exception_clear();
            fallback.to_string()
        });
    desc
}

fn jstring_to_rust(env: &mut JNIEnv<'_>, obj: JObject<'_>) -> Result<String, String> {
    if obj.is_null() {
        return Ok(String::new());
    }
    env.get_string(&JString::from(obj))
        .map(|s| s.to_string_lossy().into_owned())
        .map_err(|e| format!("get_string failed: {e}"))
}

fn get_package_name(env: &mut JNIEnv<'_>, context: &JObject<'_>) -> Result<String, String> {
    let obj = env
        .call_method(context, "getPackageName", "()Ljava/lang/String;", &[])
        .map_err(|e| take_java_exception(env, &format!("getPackageName failed: {e}")))?
        .l()
        .map_err(|e| format!("getPackageName cast failed: {e}"))?;
    jstring_to_rust(env, obj)
}

fn get_cache_dir(env: &mut JNIEnv<'_>, context: &JObject<'_>) -> Result<PathBuf, String> {
    let dir_obj = env
        .call_method(context, "getCacheDir", "()Ljava/io/File;", &[])
        .map_err(|e| take_java_exception(env, &format!("getCacheDir failed: {e}")))?
        .l()
        .map_err(|e| format!("getCacheDir cast failed: {e}"))?;
    if dir_obj.is_null() {
        return Err("getCacheDir returned null".into());
    }
    let path_obj = env
        .call_method(&dir_obj, "getAbsolutePath", "()Ljava/lang/String;", &[])
        .map_err(|e| take_java_exception(env, &format!("getAbsolutePath failed: {e}")))?
        .l()
        .map_err(|e| format!("getAbsolutePath cast failed: {e}"))?;
    Ok(PathBuf::from(jstring_to_rust(env, path_obj)?))
}

fn get_sdk_int(env: &mut JNIEnv<'_>) -> i32 {
    env.get_static_field("android/os/Build$VERSION", "SDK_INT", "I")
        .ok()
        .and_then(|v| v.i().ok())
        .unwrap_or(0)
}

fn hash_cache_key(parts: &[&str]) -> String {
    let mut h = DefaultHasher::new();
    for p in parts {
        p.hash(&mut h);
        0xffu8.hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

fn file_fingerprint(path: &str) -> String {
    match fs::metadata(path) {
        Ok(meta) => {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            format!("{}:{}", meta.len(), mtime)
        }
        Err(_) => "0:0".to_string(),
    }
}

pub fn is_jni_ready() -> bool {
    let ctx = ndk_context::android_context();
    !ctx.vm().is_null() && !ctx.context().is_null()
}

pub fn has_all_files_permission() -> Value {
    match with_jni(|env, _context| {
        let sdk = get_sdk_int(env);
        if sdk < 30 {
            return Ok(json!({ "granted": true, "sdkInt": sdk, "supported": false }));
        }
        let granted = env
            .call_static_method("android/os/Environment", "isExternalStorageManager", "()Z", &[])
            .map_err(|e| take_java_exception(env, &format!("isExternalStorageManager failed: {e}")))?
            .z()
            .map_err(|e| format!("isExternalStorageManager bool cast failed: {e}"))?;
        Ok(json!({ "granted": granted, "sdkInt": sdk, "supported": true }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "granted": false, "sdkInt": 0, "supported": false, "error": err }),
    }
}

pub fn open_all_files_permission() -> Value {
    match with_jni(|env, context| {
        let pkg = get_package_name(env, context)?;
        let pkg_uri_str = format!("package:{pkg}");

        // 1. Primary: Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION with package:<pkg>
        let try_start = |env: &mut JNIEnv<'_>, action: &str, uri_opt: Option<&str>| -> Result<(), String> {
            let action_j = env
                .new_string(action)
                .map_err(|e| format!("new_string action failed: {e}"))?;
            let intent = if let Some(uri_s) = uri_opt {
                let uri_j = env
                    .new_string(uri_s)
                    .map_err(|e| format!("new_string uri failed: {e}"))?;
                let parsed_uri = env
                    .call_static_method(
                        "android/net/Uri",
                        "parse",
                        "(Ljava/lang/String;)Landroid/net/Uri;",
                        &[JValue::Object(&uri_j)],
                    )
                    .map_err(|e| take_java_exception(env, &format!("Uri.parse failed: {e}")))?
                    .l()
                    .map_err(|e| format!("Uri.parse cast failed: {e}"))?;
                env.new_object(
                    "android/content/Intent",
                    "(Ljava/lang/String;Landroid/net/Uri;)V",
                    &[JValue::Object(&action_j), JValue::Object(&parsed_uri)],
                )
                .map_err(|e| take_java_exception(env, &format!("new Intent(action, uri) failed: {e}")))?
            } else {
                env.new_object(
                    "android/content/Intent",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&action_j)],
                )
                .map_err(|e| take_java_exception(env, &format!("new Intent(action) failed: {e}")))?
            };

            let _ = env.call_method(
                &intent,
                "addFlags",
                "(I)Landroid/content/Intent;",
                &[JValue::Int(FLAG_ACTIVITY_NEW_TASK)],
            );
            env.call_method(
                context,
                "startActivity",
                "(Landroid/content/Intent;)V",
                &[JValue::Object(&intent)],
            )
            .map_err(|e| take_java_exception(env, &format!("startActivity({action}) failed: {e}")))?;
            Ok(())
        };

        if try_start(
            env,
            "android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION",
            Some(&pkg_uri_str),
        )
        .is_ok()
        {
            return Ok(json!({ "ok": true, "mode": "app_all_files" }));
        }

        // 2. Fallback: global All Files Access settings screen
        if try_start(
            env,
            "android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION",
            None,
        )
        .is_ok()
        {
            return Ok(json!({ "ok": true, "mode": "all_files_list", "fallback": true }));
        }

        // 3. Final fallback: app details settings page
        try_start(
            env,
            "android.settings.APPLICATION_DETAILS_SETTINGS",
            Some(&pkg_uri_str),
        )?;
        Ok(json!({ "ok": true, "mode": "app_details", "fallback": true }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

fn load_app_class<'local>(
    env: &mut JNIEnv<'local>,
    context: &JObject<'_>,
    class_name: &str,
) -> Option<jni::objects::JClass<'local>> {
    let cl = env
        .call_method(context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null())?;
    let name_j = env.new_string(class_name).ok()?;
    let cls_obj = env
        .call_method(
            &cl,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[JValue::Object(&name_j)],
        )
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return None;
    }
    cls_obj.map(jni::objects::JClass::from)
}

fn find_active_activity<'local>(
    env: &mut JNIEnv<'local>,
    context: &JObject<'_>,
) -> Option<JObject<'local>> {
    // 1. Direct Activity context check
    if env.is_instance_of(context, "android/app/Activity").unwrap_or(false) {
        if let Ok(local_ref) = env.new_local_ref(context) {
            return Some(local_ref);
        }
    }
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }

    // 2. NSH's own lifecycle tracker: com.longbridge.nsh.Permissions.front()
    //    App-DEX class — zero Android 14/15/16 hidden-API restrictions.
    if let Some(perms_cls) = load_app_class(env, context, "com.longbridge.nsh.Permissions") {
        let act = env
            .call_static_method(&perms_cls, "front", "()Landroid/app/Activity;", &[])
            .ok()
            .and_then(|v| v.l().ok())
            .filter(|o| !o.is_null());
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        } else if act.is_some() {
            return act;
        }
    }

    // 3. Fallback: reflect android.app.ActivityThread.currentActivityThread().mActivities
    let at_cls = env.find_class("android/app/ActivityThread").ok()?;
    let thread = env
        .call_static_method(
            &at_cls,
            "currentActivityThread",
            "()Landroid/app/ActivityThread;",
            &[],
        )
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return None;
    }
    let thread = thread?;

    let m_activities_field_name = env.new_string("mActivities").ok()?;
    let field = env
        .call_method(
            &at_cls,
            "getDeclaredField",
            "(Ljava/lang/String;)Ljava/lang/reflect/Field;",
            &[JValue::Object(&m_activities_field_name)],
        )
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return None;
    }
    let field = field?;
    let _ = env.call_method(&field, "setAccessible", "(Z)V", &[JValue::Bool(1)]);
    let activities_map = env
        .call_method(
            &field,
            "get",
            "(Ljava/lang/Object;)Ljava/lang/Object;",
            &[JValue::Object(&thread)],
        )
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return None;
    }
    let activities_map = activities_map?;
    let values = env
        .call_method(&activities_map, "values", "()Ljava/util/Collection;", &[])
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null())?;
    let iter = env
        .call_method(&values, "iterator", "()Ljava/util/Iterator;", &[])
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null())?;

    let mut fallback_activity: Option<JObject<'local>> = None;
    while env
        .call_method(&iter, "hasNext", "()Z", &[])
        .ok()
        .and_then(|v| v.z().ok())
        .unwrap_or(false)
    {
        let rec = match env
            .call_method(&iter, "next", "()Ljava/lang/Object;", &[])
            .ok()
            .and_then(|v| v.l().ok())
        {
            Some(r) if !r.is_null() => r,
            _ => continue,
        };
        let rec_cls = match env.get_object_class(&rec) {
            Ok(c) => c,
            Err(_) => continue,
        };
        let paused = env
            .get_field(&rec, "paused", "Z")
            .ok()
            .and_then(|v| v.z().ok())
            .unwrap_or(true);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        let act = env
            .get_field(&rec, "activity", "Landroid/app/Activity;")
            .ok()
            .and_then(|v| v.l().ok())
            .filter(|o| !o.is_null());
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
            let _ = rec_cls;
            continue;
        }
        let _ = rec_cls;
        if let Some(a) = act {
            if !paused {
                return Some(a);
            }
            if fallback_activity.is_none() {
                fallback_activity = Some(a);
            }
        }
    }
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }
    fallback_activity
}

fn is_on_main_looper(env: &mut JNIEnv<'_>) -> bool {
    let main_looper = env
        .call_static_method("android/os/Looper", "getMainLooper", "()Landroid/os/Looper;", &[])
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    let my_looper = env
        .call_static_method("android/os/Looper", "myLooper", "()Landroid/os/Looper;", &[])
        .ok()
        .and_then(|v| v.l().ok())
        .filter(|o| !o.is_null());
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
        return false;
    }
    match (main_looper, my_looper) {
        (Some(m), Some(cur)) => env.is_same_object(&m, &cur).unwrap_or(false),
        _ => false,
    }
}

pub fn set_screen_orientation(mode: &str) -> Value {
    let (normalized, code, hide_bar) = match mode {
        "landscape" => ("landscape", SCREEN_ORIENTATION_SENSOR_LANDSCAPE, true),
        "portrait" => ("portrait", SCREEN_ORIENTATION_SENSOR_PORTRAIT, true),
        "unspecified" | "auto" | "reset" => ("unspecified", SCREEN_ORIENTATION_UNSPECIFIED, false),
        _ => {
            return json!({
                "ok": false,
                "error": format!("unsupported orientation mode: {mode}")
            });
        }
    };

    match with_jni(|env, context| {
        let activity = find_active_activity(env, context)
            .ok_or_else(|| "no active foreground Activity found".to_string())?;
        // Activity.setRequestedOrientation is a Binder IPC to ActivityTaskManagerService
        // and is safe to invoke from any attached thread.
        env.call_method(
            &activity,
            "setRequestedOrientation",
            "(I)V",
            &[JValue::Int(code)],
        )
        .map_err(|e| take_java_exception(env, &format!("setRequestedOrientation({code}) failed: {e}")))?;

        // Best-effort immersive status bar toggle when running on Android's UI thread.
        let mut status_bar_applied = false;
        if is_on_main_looper(env) {
            if let Some(sysui_cls) = load_app_class(env, context, "com.longbridge.nsh.SystemUi") {
                let style = if hide_bar { 1 } else { 0 };
                let res = env.call_static_method(
                    &sysui_cls,
                    "statusBar",
                    "(Landroid/content/Context;IZZ)V",
                    &[
                        JValue::Object(&activity),
                        JValue::Int(style),
                        JValue::Bool(if hide_bar { 1 } else { 0 }),
                        JValue::Bool(if hide_bar { 1 } else { 0 }),
                    ],
                );
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                } else if res.is_ok() {
                    status_bar_applied = true;
                }
            }
        }

        Ok(json!({
            "ok": true,
            "mode": normalized,
            "code": code,
            "statusBarApplied": status_bar_applied
        }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

pub fn restart_app() -> Value {
    let launch_res = with_jni(|env, context| {
        let pkg = get_package_name(env, context)?;
        let pkg_j = env
            .new_string(&pkg)
            .map_err(|e| format!("new_string pkg failed: {e}"))?;
        let pm = env
            .call_method(
                context,
                "getPackageManager",
                "()Landroid/content/pm/PackageManager;",
                &[],
            )
            .map_err(|e| take_java_exception(env, &format!("getPackageManager failed: {e}")))?
            .l()
            .map_err(|e| format!("getPackageManager cast failed: {e}"))?;
        let launch_intent = env
            .call_method(
                &pm,
                "getLaunchIntentForPackage",
                "(Ljava/lang/String;)Landroid/content/Intent;",
                &[JValue::Object(&pkg_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("getLaunchIntentForPackage failed: {e}")))?
            .l()
            .map_err(|e| format!("launchIntent cast failed: {e}"))?;
        if launch_intent.is_null() {
            return Err(format!("no launch intent found for package {pkg}"));
        }

        // Prefer Intent.makeRestartActivityTask(component) so system_server recreates the root task cleanly.
        let component_opt = env
            .call_method(&launch_intent, "getComponent", "()Landroid/content/ComponentName;", &[])
            .ok()
            .and_then(|v| v.l().ok())
            .filter(|o| !o.is_null());

        let restart_intent = if let Some(component) = component_opt {
            env.call_static_method(
                "android/content/Intent",
                "makeRestartActivityTask",
                "(Landroid/content/ComponentName;)Landroid/content/Intent;",
                &[JValue::Object(&component)],
            )
            .ok()
            .and_then(|v| v.l().ok())
            .filter(|o| !o.is_null())
            .unwrap_or(launch_intent)
        } else {
            launch_intent
        };

        let _ = env.call_method(
            &restart_intent,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_CLEAR_TASK)],
        );
        let _ = env.call_method(
            &restart_intent,
            "setPackage",
            "(Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&pkg_j)],
        );
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }

        // 1. Best-effort AlarmManager relaunch (+280ms) as backup in case OEM ROM blocks background startActivity.
        let pi_flags = if get_sdk_int(env) >= 23 {
            FLAG_UPDATE_CURRENT | FLAG_IMMUTABLE
        } else {
            FLAG_UPDATE_CURRENT
        };
        if let Ok(pi_val) = env.call_static_method(
            "android/app/PendingIntent",
            "getActivity",
            "(Landroid/content/Context;ILandroid/content/Intent;I)Landroid/app/PendingIntent;",
            &[
                JValue::Object(context),
                JValue::Int(0x4F57),
                JValue::Object(&restart_intent),
                JValue::Int(pi_flags),
            ],
        ) {
            if let Ok(pi) = pi_val.l() {
                if !pi.is_null() {
                    if let Ok(alarm_svc_name) = env.new_string("alarm") {
                        if let Ok(am_val) = env.call_method(
                            context,
                            "getSystemService",
                            "(Ljava/lang/String;)Ljava/lang/Object;",
                            &[JValue::Object(&alarm_svc_name)],
                        ) {
                            if let Ok(am) = am_val.l() {
                                if !am.is_null() {
                                    let now_ms = env
                                        .call_static_method(
                                            "java/lang/System",
                                            "currentTimeMillis",
                                            "()J",
                                            &[],
                                        )
                                        .ok()
                                        .and_then(|v| v.j().ok())
                                        .unwrap_or(0);
                                    if now_ms > 0 {
                                        let _ = env.call_method(
                                            &am,
                                            "set",
                                            "(IJLandroid/app/PendingIntent;)V",
                                            &[
                                                JValue::Int(ALARM_RTC),
                                                JValue::Long(now_ms + 280),
                                                JValue::Object(&pi),
                                            ],
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }

        // 2. Direct startActivity (prefer foreground Activity so Android 10+ BAL rules allow immediate launch).
        //    Never abort before Process.killProcess if an OEM ROM throws here.
        let active_activity = find_active_activity(env, context);
        let launcher_ctx: &JObject<'_> = active_activity.as_ref().unwrap_or(context);
        let _ = env.call_method(
            launcher_ctx,
            "startActivity",
            "(Landroid/content/Intent;)V",
            &[JValue::Object(&restart_intent)],
        );
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
            // Retry via Application context if Activity launch failed
            if active_activity.is_some() {
                let _ = env.call_method(
                    context,
                    "startActivity",
                    "(Landroid/content/Intent;)V",
                    &[JValue::Object(&restart_intent)],
                );
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                }
            }
        }
        if let Some(act) = active_activity {
            let _ = env.call_method(&act, "finishAffinity", "()V", &[]);
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
            }
        }

        // Allow Binder IPC to ActivityTaskManagerService / AlarmManager to flush cleanly before killing PID.
        std::thread::sleep(std::time::Duration::from_millis(120));

        // 3. Unconditionally kill current process so system_server spawns a brand-new cold process loading the new OTA .nshpkg.
        let pid = env
            .call_static_method("android/os/Process", "myPid", "()I", &[])
            .ok()
            .and_then(|v| v.i().ok())
            .unwrap_or(0);
        if pid > 0 {
            let _ = env.call_static_method(
                "android/os/Process",
                "killProcess",
                "(I)V",
                &[JValue::Int(pid)],
            );
        }
        std::process::exit(0);
    });

    match launch_res {
        Ok(()) => json!({ "ok": true }),
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

pub fn get_pdf_page_count(path: &str) -> Value {
    if !Path::new(path).is_file() {
        return json!({ "ok": false, "error": format!("pdf file not found: {path}") });
    }
    match with_jni(|env, _context| {
        let path_j = env
            .new_string(path)
            .map_err(|e| format!("new_string pdf path failed: {e}"))?;
        let file_obj = env
            .new_object("java/io/File", "(Ljava/lang/String;)V", &[JValue::Object(&path_j)])
            .map_err(|e| take_java_exception(env, &format!("new File failed: {e}")))?;
        let pfd = env
            .call_static_method(
                "android/os/ParcelFileDescriptor",
                "open",
                "(Ljava/io/File;I)Landroid/os/ParcelFileDescriptor;",
                &[JValue::Object(&file_obj), JValue::Int(MODE_READ_ONLY)],
            )
            .map_err(|e| take_java_exception(env, &format!("ParcelFileDescriptor.open failed: {e}")))?
            .l()
            .map_err(|e| format!("pfd cast failed: {e}"))?;
        let renderer = env
            .new_object(
                "android/graphics/pdf/PdfRenderer",
                "(Landroid/os/ParcelFileDescriptor;)V",
                &[JValue::Object(&pfd)],
            )
            .map_err(|e| {
                let msg = take_java_exception(env, &format!("new PdfRenderer failed: {e}"));
                let _ = env.call_method(&pfd, "close", "()V", &[]);
                msg
            })?;
        let count = env
            .call_method(&renderer, "getPageCount", "()I", &[])
            .map_err(|e| take_java_exception(env, &format!("getPageCount failed: {e}")))?
            .i()
            .unwrap_or(0);
        let _ = env.call_method(&renderer, "close", "()V", &[]);
        let _ = env.call_method(&pfd, "close", "()V", &[]);
        Ok(json!({ "ok": true, "pageCount": count }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

fn write_bitmap_png(env: &mut JNIEnv<'_>, bitmap: &JObject<'_>, out_path: &Path) -> Result<(), String> {
    if let Some(parent) = out_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp_path = out_path.with_extension("png.tmp");
    let tmp_str = tmp_path.to_string_lossy().into_owned();
    let tmp_j = env
        .new_string(&tmp_str)
        .map_err(|e| format!("new_string tmp path failed: {e}"))?;
    let fos = env
        .new_object(
            "java/io/FileOutputStream",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&tmp_j)],
        )
        .map_err(|e| take_java_exception(env, &format!("new FileOutputStream failed: {e}")))?;

    let png_fmt = env
        .get_static_field(
            "android/graphics/Bitmap$CompressFormat",
            "PNG",
            "Landroid/graphics/Bitmap$CompressFormat;",
        )
        .map_err(|e| take_java_exception(env, &format!("CompressFormat.PNG failed: {e}")))?
        .l()
        .map_err(|e| format!("CompressFormat cast failed: {e}"))?;

    let compressed = env
        .call_method(
            bitmap,
            "compress",
            "(Landroid/graphics/Bitmap$CompressFormat;ILjava/io/OutputStream;)Z",
            &[
                JValue::Object(&png_fmt),
                JValue::Int(100),
                JValue::Object(&fos),
            ],
        )
        .map_err(|e| take_java_exception(env, &format!("Bitmap.compress failed: {e}")))?
        .z()
        .unwrap_or(false);
    let _ = env.call_method(&fos, "flush", "()V", &[]);
    let _ = env.call_method(&fos, "close", "()V", &[]);

    if !compressed {
        let _ = fs::remove_file(&tmp_path);
        return Err("Bitmap.compress returned false".into());
    }
    fs::rename(&tmp_path, out_path).map_err(|e| format!("rename png cache failed: {e}"))?;
    Ok(())
}

pub fn render_pdf_page(path: &str, page_index: i32, max_width: i32) -> Value {
    if !Path::new(path).is_file() {
        return json!({ "ok": false, "error": format!("pdf file not found: {path}") });
    }
    let target_w = max_width.clamp(360, 2200);
    let fp = file_fingerprint(path);
    match with_jni(|env, context| {
        let cache_dir = get_cache_dir(env, context)?.join("owl_pdf_cache");
        let key = hash_cache_key(&[path, &fp, &page_index.to_string(), &target_w.to_string()]);
        let out_path = cache_dir.join(format!("pdf_{key}.png"));

        let path_j = env
            .new_string(path)
            .map_err(|e| format!("new_string pdf path failed: {e}"))?;
        let file_obj = env
            .new_object("java/io/File", "(Ljava/lang/String;)V", &[JValue::Object(&path_j)])
            .map_err(|e| take_java_exception(env, &format!("new File failed: {e}")))?;
        let pfd = env
            .call_static_method(
                "android/os/ParcelFileDescriptor",
                "open",
                "(Ljava/io/File;I)Landroid/os/ParcelFileDescriptor;",
                &[JValue::Object(&file_obj), JValue::Int(MODE_READ_ONLY)],
            )
            .map_err(|e| take_java_exception(env, &format!("ParcelFileDescriptor.open failed: {e}")))?
            .l()
            .map_err(|e| format!("pfd cast failed: {e}"))?;
        let renderer = env
            .new_object(
                "android/graphics/pdf/PdfRenderer",
                "(Landroid/os/ParcelFileDescriptor;)V",
                &[JValue::Object(&pfd)],
            )
            .map_err(|e| {
                let msg = take_java_exception(env, &format!("new PdfRenderer failed: {e}"));
                let _ = env.call_method(&pfd, "close", "()V", &[]);
                msg
            })?;
        let page_count = env
            .call_method(&renderer, "getPageCount", "()I", &[])
            .map_err(|e| take_java_exception(env, &format!("getPageCount failed: {e}")))?
            .i()
            .unwrap_or(0);
        if page_count <= 0 {
            let _ = env.call_method(&renderer, "close", "()V", &[]);
            let _ = env.call_method(&pfd, "close", "()V", &[]);
            return Err("PDF has 0 pages".into());
        }
        let clamped_idx = page_index.clamp(0, page_count - 1);
        let page = env
            .call_method(
                &renderer,
                "openPage",
                "(I)Landroid/graphics/pdf/PdfRenderer$Page;",
                &[JValue::Int(clamped_idx)],
            )
            .map_err(|e| {
                let msg = take_java_exception(env, &format!("openPage failed: {e}"));
                let _ = env.call_method(&renderer, "close", "()V", &[]);
                let _ = env.call_method(&pfd, "close", "()V", &[]);
                msg
            })?
            .l()
            .map_err(|e| format!("openPage cast failed: {e}"))?;

        let pw = env
            .call_method(&page, "getWidth", "()I", &[])
            .ok()
            .and_then(|v| v.i().ok())
            .unwrap_or(595)
            .max(1);
        let ph = env
            .call_method(&page, "getHeight", "()I", &[])
            .ok()
            .and_then(|v| v.i().ok())
            .unwrap_or(842)
            .max(1);

        let w = target_w;
        let h = (((ph as f64) * (w as f64) / (pw as f64)).round() as i32).clamp(100, 4096);

        // Return immediately if cache PNG already exists and is non-empty
        if fs::metadata(&out_path).map(|m| m.len() > 64).unwrap_or(false) {
            let _ = env.call_method(&page, "close", "()V", &[]);
            let _ = env.call_method(&renderer, "close", "()V", &[]);
            let _ = env.call_method(&pfd, "close", "()V", &[]);
            return Ok(json!({
                "ok": true,
                "uri": format!("file://{}", out_path.to_string_lossy()),
                "width": w,
                "height": h,
                "pageCount": page_count,
                "pageIndex": clamped_idx,
                "cached": true
            }));
        }

        let argb_8888 = env
            .get_static_field(
                "android/graphics/Bitmap$Config",
                "ARGB_8888",
                "Landroid/graphics/Bitmap$Config;",
            )
            .map_err(|e| take_java_exception(env, &format!("Bitmap.Config.ARGB_8888 failed: {e}")))?
            .l()
            .map_err(|e| format!("Bitmap.Config cast failed: {e}"))?;

        let bitmap = env
            .call_static_method(
                "android/graphics/Bitmap",
                "createBitmap",
                "(IILandroid/graphics/Bitmap$Config;)Landroid/graphics/Bitmap;",
                &[JValue::Int(w), JValue::Int(h), JValue::Object(&argb_8888)],
            )
            .map_err(|e| take_java_exception(env, &format!("Bitmap.createBitmap failed: {e}")))?
            .l()
            .map_err(|e| format!("createBitmap cast failed: {e}"))?;

        // Fill crisp white page background before rendering PDF content
        let _ = env.call_method(&bitmap, "eraseColor", "(I)V", &[JValue::Int(-1)]);

        let null_obj = JObject::null();
        let render_res = env.call_method(
            &page,
            "render",
            "(Landroid/graphics/Bitmap;Landroid/graphics/Rect;Landroid/graphics/Matrix;I)V",
            &[
                JValue::Object(&bitmap),
                JValue::Object(&null_obj),
                JValue::Object(&null_obj),
                JValue::Int(RENDER_MODE_FOR_DISPLAY),
            ],
        );
        let save_res = if let Err(e) = render_res {
            Err(take_java_exception(env, &format!("Page.render failed: {e}")))
        } else {
            write_bitmap_png(env, &bitmap, &out_path)
        };

        let _ = env.call_method(&bitmap, "recycle", "()V", &[]);
        let _ = env.call_method(&page, "close", "()V", &[]);
        let _ = env.call_method(&renderer, "close", "()V", &[]);
        let _ = env.call_method(&pfd, "close", "()V", &[]);
        save_res?;

        Ok(json!({
            "ok": true,
            "uri": format!("file://{}", out_path.to_string_lossy()),
            "width": w,
            "height": h,
            "pageCount": page_count,
            "pageIndex": clamped_idx,
            "cached": false
        }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

pub fn extract_apk_icon(path: &str) -> Value {
    if !Path::new(path).is_file() {
        return json!({ "ok": false, "error": format!("apk file not found: {path}") });
    }
    let fp = file_fingerprint(path);
    match with_jni(|env, context| {
        let cache_dir = get_cache_dir(env, context)?.join("owl_apk_icons");
        let key = hash_cache_key(&[path, &fp]);
        let out_path = cache_dir.join(format!("apk_{key}.png"));

        let pm = env
            .call_method(
                context,
                "getPackageManager",
                "()Landroid/content/pm/PackageManager;",
                &[],
            )
            .map_err(|e| take_java_exception(env, &format!("getPackageManager failed: {e}")))?
            .l()
            .map_err(|e| format!("getPackageManager cast failed: {e}"))?;

        let path_j = env
            .new_string(path)
            .map_err(|e| format!("new_string apk path failed: {e}"))?;
        let pkg_info = env
            .call_method(
                &pm,
                "getPackageArchiveInfo",
                "(Ljava/lang/String;I)Landroid/content/pm/PackageInfo;",
                &[JValue::Object(&path_j), JValue::Int(0)],
            )
            .map_err(|e| take_java_exception(env, &format!("getPackageArchiveInfo failed: {e}")))?
            .l()
            .map_err(|e| format!("PackageInfo cast failed: {e}"))?;
        if pkg_info.is_null() {
            return Err("invalid or unreadable APK archive".into());
        }

        let package_name = env
            .get_field(&pkg_info, "packageName", "Ljava/lang/String;")
            .ok()
            .and_then(|v| v.l().ok())
            .and_then(|o| jstring_to_rust(env, o).ok())
            .unwrap_or_default();
        let version_name = env
            .get_field(&pkg_info, "versionName", "Ljava/lang/String;")
            .ok()
            .and_then(|v| v.l().ok())
            .and_then(|o| jstring_to_rust(env, o).ok())
            .unwrap_or_default();

        let app_info = env
            .get_field(&pkg_info, "applicationInfo", "Landroid/content/pm/ApplicationInfo;")
            .map_err(|e| take_java_exception(env, &format!("applicationInfo field failed: {e}")))?
            .l()
            .map_err(|e| format!("applicationInfo cast failed: {e}"))?;
        if app_info.is_null() {
            return Err("APK missing applicationInfo".into());
        }

        // Essential on Android: set sourceDir & publicSourceDir before loading APK resources/icon
        let _ = env.set_field(&app_info, "sourceDir", "Ljava/lang/String;", JValue::Object(&path_j));
        let _ = env.set_field(
            &app_info,
            "publicSourceDir",
            "Ljava/lang/String;",
            JValue::Object(&path_j),
        );

        let app_label = env
            .call_method(
                &app_info,
                "loadLabel",
                "(Landroid/content/pm/PackageManager;)Ljava/lang/CharSequence;",
                &[JValue::Object(&pm)],
            )
            .ok()
            .and_then(|v| v.l().ok())
            .and_then(|cs| {
                env.call_method(&cs, "toString", "()Ljava/lang/String;", &[])
                    .ok()
                    .and_then(|v| v.l().ok())
            })
            .and_then(|s| jstring_to_rust(env, s).ok())
            .unwrap_or_default();

        if fs::metadata(&out_path).map(|m| m.len() > 64).unwrap_or(false) {
            return Ok(json!({
                "ok": true,
                "uri": format!("file://{}", out_path.to_string_lossy()),
                "appLabel": app_label,
                "packageName": package_name,
                "versionName": version_name,
                "cached": true
            }));
        }

        let drawable = env
            .call_method(
                &app_info,
                "loadIcon",
                "(Landroid/content/pm/PackageManager;)Landroid/graphics/drawable/Drawable;",
                &[JValue::Object(&pm)],
            )
            .map_err(|e| take_java_exception(env, &format!("loadIcon failed: {e}")))?
            .l()
            .map_err(|e| format!("Drawable cast failed: {e}"))?;
        if drawable.is_null() {
            return Err("APK returned null icon drawable".into());
        }

        let icon_size = 96i32;
        let argb_8888 = env
            .get_static_field(
                "android/graphics/Bitmap$Config",
                "ARGB_8888",
                "Landroid/graphics/Bitmap$Config;",
            )
            .map_err(|e| take_java_exception(env, &format!("Bitmap.Config failed: {e}")))?
            .l()
            .map_err(|e| format!("Bitmap.Config cast failed: {e}"))?;
        let bitmap = env
            .call_static_method(
                "android/graphics/Bitmap",
                "createBitmap",
                "(IILandroid/graphics/Bitmap$Config;)Landroid/graphics/Bitmap;",
                &[
                    JValue::Int(icon_size),
                    JValue::Int(icon_size),
                    JValue::Object(&argb_8888),
                ],
            )
            .map_err(|e| take_java_exception(env, &format!("createBitmap failed: {e}")))?
            .l()
            .map_err(|e| format!("Bitmap cast failed: {e}"))?;
        let canvas = env
            .new_object(
                "android/graphics/Canvas",
                "(Landroid/graphics/Bitmap;)V",
                &[JValue::Object(&bitmap)],
            )
            .map_err(|e| take_java_exception(env, &format!("new Canvas failed: {e}")))?;

        let _ = env.call_method(
            &drawable,
            "setBounds",
            "(IIII)V",
            &[
                JValue::Int(0),
                JValue::Int(0),
                JValue::Int(icon_size),
                JValue::Int(icon_size),
            ],
        );
        let draw_res = env.call_method(
            &drawable,
            "draw",
            "(Landroid/graphics/Canvas;)V",
            &[JValue::Object(&canvas)],
        );
        let save_res = if let Err(e) = draw_res {
            Err(take_java_exception(env, &format!("Drawable.draw failed: {e}")))
        } else {
            write_bitmap_png(env, &bitmap, &out_path)
        };
        let _ = env.call_method(&bitmap, "recycle", "()V", &[]);
        save_res?;

        Ok(json!({
            "ok": true,
            "uri": format!("file://{}", out_path.to_string_lossy()),
            "appLabel": app_label,
            "packageName": package_name,
            "versionName": version_name,
            "cached": false
        }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

fn infer_mime_type(env: &mut JNIEnv<'_>, path: &str, explicit_mime: &str) -> String {
    let trimmed = explicit_mime.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "apk" => return "application/vnd.android.package-archive".to_string(),
        "pdf" => return "application/pdf".to_string(),
        "md" | "markdown" | "txt" | "log" | "csv" | "ini" | "toml" | "yaml" | "yml" => {
            return "text/plain".to_string();
        }
        "json" => return "application/json".to_string(),
        "zip" => return "application/zip".to_string(),
        "7z" => return "application/x-7z-compressed".to_string(),
        "rar" => return "application/vnd.rar".to_string(),
        "mp4" | "m4v" => return "video/mp4".to_string(),
        "mkv" => return "video/x-matroska".to_string(),
        "mov" => return "video/quicktime".to_string(),
        "webm" => return "video/webm".to_string(),
        "mp3" => return "audio/mpeg".to_string(),
        "m4a" | "aac" => return "audio/mp4".to_string(),
        "flac" => return "audio/flac".to_string(),
        "wav" => return "audio/wav".to_string(),
        "ogg" | "opus" => return "audio/ogg".to_string(),
        "jpg" | "jpeg" => return "image/jpeg".to_string(),
        "png" => return "image/png".to_string(),
        "webp" => return "image/webp".to_string(),
        "gif" => return "image/gif".to_string(),
        "svg" => return "image/svg+xml".to_string(),
        "doc" => return "application/msword".to_string(),
        "docx" => {
            return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                .to_string();
        }
        "xls" => return "application/vnd.ms-excel".to_string(),
        "xlsx" => {
            return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".to_string();
        }
        "ppt" => return "application/vnd.ms-powerpoint".to_string(),
        "pptx" => {
            return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                .to_string();
        }
        _ => {}
    }

    if !ext.is_empty() {
        let found = env
            .call_static_method(
                "android/webkit/MimeTypeMap",
                "getSingleton",
                "()Landroid/webkit/MimeTypeMap;",
                &[],
            )
            .ok()
            .and_then(|v| v.l().ok())
            .and_then(|map| {
                let ext_j = env.new_string(&ext).ok()?;
                env.call_method(
                    &map,
                    "getMimeTypeFromExtension",
                    "(Ljava/lang/String;)Ljava/lang/String;",
                    &[JValue::Object(&ext_j)],
                )
                .ok()
                .and_then(|v| v.l().ok())
                .and_then(|s| jstring_to_rust(env, s).ok())
            })
            .filter(|s| !s.is_empty());
        if let Some(mime) = found {
            return mime;
        }
    }
    "*/*".to_string()
}

/// Builds a `content://<pkg>.files/<canonicalPath>` URI matching NSH's built-in
/// `com.longbridge.nsh.FilesProvider` (`Uri.Builder().scheme("content").authority(pkg + ".files").appendPath(path)`).
fn build_files_provider_uri<'local>(
    env: &mut JNIEnv<'local>,
    pkg: &str,
    served_path: &Path,
) -> Result<JObject<'local>, String> {
    let canonical = fs::canonicalize(served_path).unwrap_or_else(|_| served_path.to_path_buf());
    let canonical_str = canonical.to_string_lossy().into_owned();
    let scheme_j = env
        .new_string("content")
        .map_err(|e| format!("new_string scheme failed: {e}"))?;
    let auth_j = env
        .new_string(format!("{pkg}.files"))
        .map_err(|e| format!("new_string authority failed: {e}"))?;
    let path_j = env
        .new_string(&canonical_str)
        .map_err(|e| format!("new_string served path failed: {e}"))?;

    let builder = env
        .new_object("android/net/Uri$Builder", "()V", &[])
        .map_err(|e| take_java_exception(env, &format!("new Uri.Builder failed: {e}")))?;
    let _ = env
        .call_method(
            &builder,
            "scheme",
            "(Ljava/lang/String;)Landroid/net/Uri$Builder;",
            &[JValue::Object(&scheme_j)],
        )
        .map_err(|e| take_java_exception(env, &format!("Uri.Builder.scheme failed: {e}")))?;
    let _ = env
        .call_method(
            &builder,
            "authority",
            "(Ljava/lang/String;)Landroid/net/Uri$Builder;",
            &[JValue::Object(&auth_j)],
        )
        .map_err(|e| take_java_exception(env, &format!("Uri.Builder.authority failed: {e}")))?;
    let _ = env
        .call_method(
            &builder,
            "appendPath",
            "(Ljava/lang/String;)Landroid/net/Uri$Builder;",
            &[JValue::Object(&path_j)],
        )
        .map_err(|e| take_java_exception(env, &format!("Uri.Builder.appendPath failed: {e}")))?;
    env.call_method(&builder, "build", "()Landroid/net/Uri;", &[])
        .map_err(|e| take_java_exception(env, &format!("Uri.Builder.build failed: {e}")))?
        .l()
        .map_err(|e| format!("Uri.Builder.build cast failed: {e}"))
}

/// Queries Android's MediaStore external files table for an existing `content://media/external/file/<id>` URI.
fn query_mediastore_content_uri<'local>(
    env: &mut JNIEnv<'local>,
    context: &JObject<'_>,
    path: &str,
) -> Option<JObject<'local>> {
    let resolver = env
        .call_method(
            context,
            "getContentResolver",
            "()Landroid/content/ContentResolver;",
            &[],
        )
        .ok()?
        .l()
        .ok()?;
    let vol_j = env.new_string("external").ok()?;
    let base_uri = env
        .call_static_method(
            "android/provider/MediaStore$Files",
            "getContentUri",
            "(Ljava/lang/String;)Landroid/net/Uri;",
            &[JValue::Object(&vol_j)],
        )
        .ok()?
        .l()
        .ok()?;

    let str_class = env.find_class("java/lang/String").ok()?;
    let id_col = env.new_string("_id").ok()?;
    let projection = env.new_object_array(1, &str_class, &id_col).ok()?;
    let selection = env.new_string("_data=?").ok()?;
    let path_j = env.new_string(path).ok()?;
    let sel_args = env.new_object_array(1, &str_class, &path_j).ok()?;
    let null_obj = JObject::null();

    let cursor = env
        .call_method(
            &resolver,
            "query",
            "(Landroid/net/Uri;[Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;Ljava/lang/String;)Landroid/database/Cursor;",
            &[
                JValue::Object(&base_uri),
                JValue::Object(&projection),
                JValue::Object(&selection),
                JValue::Object(&sel_args),
                JValue::Object(&null_obj),
            ],
        )
        .ok()
        .and_then(|v| v.l().ok())?;
    if cursor.is_null() {
        return None;
    }

    let moved = env
        .call_method(&cursor, "moveToFirst", "()Z", &[])
        .ok()
        .and_then(|v| v.z().ok())
        .unwrap_or(false);
    let row_id = if moved {
        env.call_method(&cursor, "getLong", "(I)J", &[JValue::Int(0)])
            .ok()
            .and_then(|v| v.j().ok())
    } else {
        None
    };
    let _ = env.call_method(&cursor, "close", "()V", &[]);
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }

    let id = row_id?;
    env.call_static_method(
        "android/content/ContentUris",
        "withAppendedId",
        "(Landroid/net/Uri;J)Landroid/net/Uri;",
        &[JValue::Object(&base_uri), JValue::Long(id)],
    )
    .ok()
    .and_then(|v| v.l().ok())
}

fn sanitize_stage_filename(path: &str, fallback_name: &str) -> String {
    let raw = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_name);
    raw.chars()
        .map(|c| match c {
            '/' | '\\' | '\0' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect()
}

fn stage_file_in_cache(cache_dir: &Path, subdir: &str, src_path: &str, max_bytes: u64) -> Result<PathBuf, String> {
    let meta = fs::metadata(src_path).map_err(|e| format!("cannot stat source file: {e}"))?;
    if !meta.is_file() {
        return Err(format!("not a file: {src_path}"));
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "文件过大（{} MB），暂不支持拷贝到临时共享缓存",
            meta.len() / (1024 * 1024)
        ));
    }

    let stage_dir = cache_dir.join(subdir);
    fs::create_dir_all(&stage_dir).map_err(|e| format!("create stage dir failed: {e}"))?;

    // Evict stale staged files older than 2 hours so cache does not grow unbounded
    if let Ok(entries) = fs::read_dir(&stage_dir) {
        let now_secs = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        for ent in entries.flatten() {
            if let Ok(m) = ent.metadata()
                && m.is_file()
                && let Ok(mod_t) = m.modified()
                && let Ok(d) = mod_t.duration_since(UNIX_EPOCH)
                && now_secs.saturating_sub(d.as_secs()) > 7200
            {
                let _ = fs::remove_file(ent.path());
            }
        }
    }

    let fp = file_fingerprint(src_path);
    let key = hash_cache_key(&[src_path, &fp]);
    let file_name = sanitize_stage_filename(src_path, "file.bin");
    let staged_path = stage_dir.join(format!("{}_{}", &key[..10], file_name));

    if let Ok(existing) = fs::metadata(&staged_path)
        && existing.is_file()
        && existing.len() == meta.len()
    {
        return Ok(staged_path);
    }

    let copied = crate::fs_net::copy_file_streaming(src_path, &staged_path.to_string_lossy());
    if copied.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let err = copied
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("copy to FilesProvider cache failed");
        return Err(err.to_string());
    }
    Ok(staged_path)
}

/// Checks `PackageManager.canRequestPackageInstalls()` and launches Android's
/// native APK installer via `com.longbridge.nsh.FilesProvider` `content://` URI
/// (zero `FileUriExposedException` across Android 8–16 and all OEMs).
pub fn install_apk(path: &str) -> Value {
    if !Path::new(path).is_file() {
        return json!({ "ok": false, "status": "error", "error": format!("apk file not found: {path}") });
    }
    match with_jni(|env, context| {
        let pkg = get_package_name(env, context)?;
        let sdk = get_sdk_int(env);
        let pm = env
            .call_method(
                context,
                "getPackageManager",
                "()Landroid/content/pm/PackageManager;",
                &[],
            )
            .map_err(|e| take_java_exception(env, &format!("getPackageManager failed: {e}")))?
            .l()
            .map_err(|e| format!("getPackageManager cast failed: {e}"))?;

        if sdk >= 26 {
            let can_install = env
                .call_method(&pm, "canRequestPackageInstalls", "()Z", &[])
                .map_err(|e| {
                    take_java_exception(env, &format!("canRequestPackageInstalls failed: {e}"))
                })?
                .z()
                .unwrap_or(false);
            if !can_install {
                let action_j = env
                    .new_string("android.settings.MANAGE_UNKNOWN_APP_SOURCES")
                    .map_err(|e| format!("new_string action failed: {e}"))?;
                let uri_j = env
                    .new_string(format!("package:{pkg}"))
                    .map_err(|e| format!("new_string package uri failed: {e}"))?;
                let parsed_uri = env
                    .call_static_method(
                        "android/net/Uri",
                        "parse",
                        "(Ljava/lang/String;)Landroid/net/Uri;",
                        &[JValue::Object(&uri_j)],
                    )
                    .map_err(|e| take_java_exception(env, &format!("Uri.parse failed: {e}")))?
                    .l()
                    .map_err(|e| format!("Uri.parse cast failed: {e}"))?;
                let perm_intent = env
                    .new_object(
                        "android/content/Intent",
                        "(Ljava/lang/String;Landroid/net/Uri;)V",
                        &[JValue::Object(&action_j), JValue::Object(&parsed_uri)],
                    )
                    .map_err(|e| take_java_exception(env, &format!("new Intent failed: {e}")))?;
                let _ = env.call_method(
                    &perm_intent,
                    "addFlags",
                    "(I)Landroid/content/Intent;",
                    &[JValue::Int(FLAG_ACTIVITY_NEW_TASK)],
                );
                let opened = env
                    .call_method(
                        context,
                        "startActivity",
                        "(Landroid/content/Intent;)V",
                        &[JValue::Object(&perm_intent)],
                    )
                    .is_ok();
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                }
                return Ok(json!({
                    "ok": false,
                    "status": "needs_permission",
                    "openedSettings": opened
                }));
            }
        }

        // Stage APK inside app cache so NSH's registered `FilesProvider` serves a
        // rock-solid `content://<pkg>.files/...` URI with FLAG_GRANT_READ_URI_PERMISSION.
        let cache_dir = get_cache_dir(env, context)?;
        let canonical_src = fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path));
        let canonical_cache = fs::canonicalize(&cache_dir).unwrap_or_else(|_| cache_dir.clone());
        let served_path = if canonical_src.starts_with(&canonical_cache) {
            canonical_src
        } else {
            stage_file_in_cache(&cache_dir, "owl_apk_install", path, 1024 * 1024 * 1024)?
        };
        let content_uri = build_files_provider_uri(env, &pkg, &served_path)?;

        let action_j = env
            .new_string("android.intent.action.VIEW")
            .map_err(|e| format!("new_string ACTION_VIEW failed: {e}"))?;
        let mime_j = env
            .new_string("application/vnd.android.package-archive")
            .map_err(|e| format!("new_string apk mime failed: {e}"))?;
        let intent = env
            .new_object(
                "android/content/Intent",
                "(Ljava/lang/String;)V",
                &[JValue::Object(&action_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("new Intent(ACTION_VIEW) failed: {e}")))?;
        let _ = env
            .call_method(
                &intent,
                "setDataAndType",
                "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
                &[JValue::Object(&content_uri), JValue::Object(&mime_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("setDataAndType failed: {e}")))?;
        let _ = env.call_method(
            &intent,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(
                FLAG_ACTIVITY_NEW_TASK | FLAG_GRANT_READ_URI_PERMISSION,
            )],
        );

        env.call_method(
            context,
            "startActivity",
            "(Landroid/content/Intent;)V",
            &[JValue::Object(&intent)],
        )
        .map_err(|e| take_java_exception(env, &format!("startActivity(installApk) failed: {e}")))?;

        Ok(json!({
            "ok": true,
            "status": "started",
            "mode": "files_provider_view"
        }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "status": "error", "error": err }),
    }
}

/// Opens any local file in another installed Android app using an Intent chooser
/// backed by a safe `content://` URI (zero-copy `MediaStore` lookup first, then
/// `com.longbridge.nsh.FilesProvider` cache fallback for unindexed/OTG files).
pub fn open_file_with_system(path: &str, mime_type: &str) -> Value {
    if !Path::new(path).is_file() {
        return json!({ "ok": false, "error": format!("file not found: {path}") });
    }
    match with_jni(|env, context| {
        let pkg = get_package_name(env, context)?;
        let mime = infer_mime_type(env, path, mime_type);
        let cache_dir = get_cache_dir(env, context)?;
        let canonical_src = fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path));
        let canonical_cache = fs::canonicalize(&cache_dir).unwrap_or_else(|_| cache_dir.clone());

        let (content_uri, source) = if canonical_src.starts_with(&canonical_cache) {
            (build_files_provider_uri(env, &pkg, &canonical_src)?, "files_provider")
        } else if let Some(ms_uri) = query_mediastore_content_uri(env, context, path) {
            (ms_uri, "mediastore")
        } else {
            let staged = stage_file_in_cache(&cache_dir, "owl_open_stage", path, MAX_STAGE_OPEN_BYTES)?;
            (build_files_provider_uri(env, &pkg, &staged)?, "files_provider_staged")
        };

        let action_j = env
            .new_string("android.intent.action.VIEW")
            .map_err(|e| format!("new_string ACTION_VIEW failed: {e}"))?;
        let mime_j = env
            .new_string(&mime)
            .map_err(|e| format!("new_string mime failed: {e}"))?;
        let intent = env
            .new_object(
                "android/content/Intent",
                "(Ljava/lang/String;)V",
                &[JValue::Object(&action_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("new Intent failed: {e}")))?;
        let _ = env
            .call_method(
                &intent,
                "setDataAndType",
                "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
                &[JValue::Object(&content_uri), JValue::Object(&mime_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("setDataAndType failed: {e}")))?;
        let _ = env.call_method(
            &intent,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(
                FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
            )],
        );

        let title_j = env
            .new_string("用其他应用打开")
            .map_err(|e| format!("new_string chooser title failed: {e}"))?;
        let chooser = env
            .call_static_method(
                "android/content/Intent",
                "createChooser",
                "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
                &[JValue::Object(&intent), JValue::Object(&title_j)],
            )
            .map_err(|e| take_java_exception(env, &format!("Intent.createChooser failed: {e}")))?
            .l()
            .map_err(|e| format!("createChooser cast failed: {e}"))?;
        let _ = env.call_method(
            &chooser,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(FLAG_ACTIVITY_NEW_TASK)],
        );

        env.call_method(
            context,
            "startActivity",
            "(Landroid/content/Intent;)V",
            &[JValue::Object(&chooser)],
        )
        .map_err(|e| take_java_exception(env, &format!("startActivity(openWith) failed: {e}")))?;

        Ok(json!({
            "ok": true,
            "mime": mime,
            "source": source
        }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

static QR_NATIVES_REGISTERED: AtomicBool = AtomicBool::new(false);

extern "system" fn jni_decode_qr_y_plane<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    y_arr: JByteArray<'local>,
    width: jint,
    height: jint,
    row_stride: jint,
    pixel_stride: jint,
) -> jstring {
    if width <= 0 || height <= 0 || row_stride < width || pixel_stride <= 0 || y_arr.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(bytes) = env.convert_byte_array(y_arr) else {
        return std::ptr::null_mut();
    };
    match crate::qr_decode::decode_qr_from_luma_strided(
        &bytes,
        width as usize,
        height as usize,
        row_stride as usize,
        pixel_stride as usize,
    ) {
        Some(text) => env
            .new_string(&text)
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut()),
        None => std::ptr::null_mut(),
    }
}

fn ensure_qr_overlay_class<'local>(
    env: &mut JNIEnv<'local>,
    context: &JObject<'_>,
) -> Result<JClass<'local>, String> {
    let cls = load_app_class(env, context, "com.owlcommander.mobile.QrScannerOverlay")
        .ok_or_else(|| "QrScannerOverlay DEX class not found (请先更新 v0.2.3 Build 14+ 底座 APK)".to_string())?;
    if !QR_NATIVES_REGISTERED.load(Ordering::Acquire) {
        let methods = [NativeMethod {
            name: "decodeQrYPlane".into(),
            sig: "([BIIII)Ljava/lang/String;".into(),
            fn_ptr: jni_decode_qr_y_plane as *mut std::ffi::c_void,
        }];
        env.register_native_methods(&cls, &methods)
            .map_err(|e| take_java_exception(env, &format!("register_native_methods(QrScannerOverlay) failed: {e}")))?;
        QR_NATIVES_REGISTERED.store(true, Ordering::Release);
    }
    Ok(cls)
}

/// Opens the native full-screen 60fps Android Camera2 + TextureView live QR scanner overlay.
/// Automatically requests runtime CAMERA permission if missing and decodes YUV_420_888 Y-planes
/// directly in Rust `rqrr` every ~120ms without any shutter tap.
pub fn start_live_qr_scan() -> Value {
    match with_jni(|env, context| {
        let activity = find_active_activity(env, context)
            .ok_or_else(|| "no active foreground Activity found".to_string())?;
        let cls = ensure_qr_overlay_class(env, context)?;
        let started = env
            .call_static_method(
                &cls,
                "start",
                "(Landroid/app/Activity;)Z",
                &[JValue::Object(&activity)],
            )
            .map_err(|e| take_java_exception(env, &format!("QrScannerOverlay.start failed: {e}")))?
            .z()
            .unwrap_or(false);
        let state_obj = env
            .call_static_method(&cls, "pollStateJson", "()Ljava/lang/String;", &[])
            .map_err(|e| take_java_exception(env, &format!("QrScannerOverlay.pollStateJson failed: {e}")))?
            .l()
            .map_err(|e| format!("pollStateJson cast failed: {e}"))?;
        let state_raw = jstring_to_rust(env, state_obj)?;
        let mut val: Value = serde_json::from_str(&state_raw).unwrap_or_else(|_| json!({}));
        if let Some(obj) = val.as_object_mut() {
            obj.insert("ok".into(), json!(started));
        }
        Ok(val)
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "state": "error", "error": err }),
    }
}

/// Polls the live Camera2 QR scanner state (`scanning` / `decoded` / `cancelled` / `needs_permission` / `error`).
pub fn poll_live_qr_scan() -> Value {
    match with_jni(|env, context| {
        let cls = ensure_qr_overlay_class(env, context)?;
        let state_obj = env
            .call_static_method(&cls, "pollStateJson", "()Ljava/lang/String;", &[])
            .map_err(|e| take_java_exception(env, &format!("QrScannerOverlay.pollStateJson failed: {e}")))?
            .l()
            .map_err(|e| format!("pollStateJson cast failed: {e}"))?;
        let state_raw = jstring_to_rust(env, state_obj)?;
        let mut val: Value = serde_json::from_str(&state_raw).unwrap_or_else(|_| json!({ "state": "idle" }));
        if let Some(obj) = val.as_object_mut() {
            obj.insert("ok".into(), json!(true));
        }
        Ok(val)
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "state": "error", "error": err }),
    }
}

/// Closes the live Camera2 QR scanner overlay and releases camera hardware immediately.
pub fn stop_live_qr_scan() -> Value {
    match with_jni(|env, context| {
        let cls = ensure_qr_overlay_class(env, context)?;
        let _ = env.call_static_method(&cls, "stop", "()V", &[]);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        Ok(json!({ "ok": true }))
    }) {
        Ok(v) => v,
        Err(err) => json!({ "ok": false, "error": err }),
    }
}

pub fn get_apk_download_progress() -> Value {
    json!({
        "active": APK_DL_ACTIVE.load(Ordering::Relaxed),
        "received": APK_DL_RECEIVED.load(Ordering::Relaxed),
        "total": APK_DL_TOTAL.load(Ordering::Relaxed),
        "mirror": get_apk_dl_mirror()
    })
}

struct ApkDownloadActiveGuard;
impl Drop for ApkDownloadActiveGuard {
    fn drop(&mut self) {
        APK_DL_ACTIVE.store(false, Ordering::Relaxed);
    }
}

fn download_apk_from_single_url(url: &str) -> Result<(PathBuf, u64), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(format!("unsupported APK URL scheme: {trimmed}"));
    }
    APK_DL_RECEIVED.store(0, Ordering::Relaxed);
    APK_DL_TOTAL.store(0, Ordering::Relaxed);

    with_jni(|env, context| {
        let cache_dir = get_cache_dir(env, context)?;
        let stage_dir = cache_dir.join("owl_apk_install");
        fs::create_dir_all(&stage_dir)
            .map_err(|e| format!("create owl_apk_install dir failed: {e}"))?;
        let part_path = stage_dir.join("OwlCommander-update.apk.part");
        let final_path = stage_dir.join("OwlCommander-update.apk");

        let mut current_url = trimmed.to_string();
        let mut conn_opt: Option<JObject<'_>> = None;

        for _redirect_hop in 0..6 {
            let url_j = env
                .new_string(&current_url)
                .map_err(|e| format!("new_string url failed: {e}"))?;
            let url_obj = env
                .new_object(
                    "java/net/URL",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&url_j)],
                )
                .map_err(|e| take_java_exception(env, &format!("new URL failed: {e}")))?;
            let conn = env
                .call_method(&url_obj, "openConnection", "()Ljava/net/URLConnection;", &[])
                .map_err(|e| take_java_exception(env, &format!("URL.openConnection failed: {e}")))?
                .l()
                .map_err(|e| format!("URLConnection cast failed: {e}"))?;
            if conn.is_null() {
                return Err("URL.openConnection returned null".into());
            }

            let _ = env.call_method(
                &conn,
                "setConnectTimeout",
                "(I)V",
                &[JValue::Int(APK_CONNECT_TIMEOUT_MS)],
            );
            let _ = env.call_method(
                &conn,
                "setReadTimeout",
                "(I)V",
                &[JValue::Int(APK_READ_TIMEOUT_MS)],
            );
            let _ = env.call_method(
                &conn,
                "setInstanceFollowRedirects",
                "(Z)V",
                &[JValue::Bool(0)],
            );
            if let Ok(method_j) = env.new_string("GET") {
                let _ = env.call_method(
                    &conn,
                    "setRequestMethod",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&method_j)],
                );
            }
            if let (Ok(ua_k), Ok(ua_v)) = (
                env.new_string("User-Agent"),
                env.new_string("OwlCommander-Android/0.2.3"),
            ) {
                let _ = env.call_method(
                    &conn,
                    "setRequestProperty",
                    "(Ljava/lang/String;Ljava/lang/String;)V",
                    &[JValue::Object(&ua_k), JValue::Object(&ua_v)],
                );
            }
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
            }

            env.call_method(&conn, "connect", "()V", &[])
                .map_err(|e| take_java_exception(env, &format!("HttpURLConnection.connect failed: {e}")))?;

            let code = env
                .call_method(&conn, "getResponseCode", "()I", &[])
                .map_err(|e| take_java_exception(env, &format!("getResponseCode failed: {e}")))?
                .i()
                .unwrap_or(0);

            if matches!(code, 301 | 302 | 303 | 307 | 308) {
                let loc_key = env
                    .new_string("Location")
                    .map_err(|e| format!("new_string Location failed: {e}"))?;
                let loc_obj = env
                    .call_method(
                        &conn,
                        "getHeaderField",
                        "(Ljava/lang/String;)Ljava/lang/String;",
                        &[JValue::Object(&loc_key)],
                    )
                    .ok()
                    .and_then(|v| v.l().ok())
                    .filter(|o| !o.is_null());
                let _ = env.call_method(&conn, "disconnect", "()V", &[]);
                let loc = match loc_obj {
                    Some(o) => jstring_to_rust(env, o)?,
                    None => return Err(format!("HTTP {code} redirect missing Location header")),
                };
                let loc_j = env
                    .new_string(&loc)
                    .map_err(|e| format!("new_string redirect loc failed: {e}"))?;
                let next_url_obj = env
                    .new_object(
                        "java/net/URL",
                        "(Ljava/net/URL;Ljava/lang/String;)V",
                        &[JValue::Object(&url_obj), JValue::Object(&loc_j)],
                    )
                    .map_err(|e| take_java_exception(env, &format!("resolve redirect URL failed: {e}")))?;
                let next_str_obj = env
                    .call_method(&next_url_obj, "toString", "()Ljava/lang/String;", &[])
                    .map_err(|e| take_java_exception(env, &format!("URL.toString failed: {e}")))?
                    .l()
                    .map_err(|e| format!("URL.toString cast failed: {e}"))?;
                current_url = jstring_to_rust(env, next_str_obj)?;
                continue;
            }

            if code != 200 {
                let _ = env.call_method(&conn, "disconnect", "()V", &[]);
                return Err(format!("HTTP {code}"));
            }

            conn_opt = Some(conn);
            break;
        }

        let conn = conn_opt.ok_or_else(|| "重定向次数过多".to_string())?;

        // Read Content-Length when provided
        let content_len = env
            .call_method(&conn, "getContentLengthLong", "()J", &[])
            .ok()
            .and_then(|v| v.j().ok())
            .unwrap_or(-1);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        if content_len > 0 {
            APK_DL_TOTAL.store(content_len as u64, Ordering::Relaxed);
        }

        let input = env
            .call_method(&conn, "getInputStream", "()Ljava/io/InputStream;", &[])
            .map_err(|e| {
                let msg = take_java_exception(env, &format!("getInputStream failed: {e}"));
                let _ = env.call_method(&conn, "disconnect", "()V", &[]);
                msg
            })?
            .l()
            .map_err(|e| format!("InputStream cast failed: {e}"))?;
        if input.is_null() {
            let _ = env.call_method(&conn, "disconnect", "()V", &[]);
            return Err("getInputStream returned null".into());
        }

        let stream_result: Result<u64, String> = (|| {
            let file = fs::File::create(&part_path)
                .map_err(|e| format!("create temp APK file failed: {e}"))?;
            let mut writer = BufWriter::with_capacity(64 * 1024, file);
            let jbuf = env
                .new_byte_array(64 * 1024)
                .map_err(|e| format!("new_byte_array failed: {e}"))?;
            let mut rust_i8_buf = vec![0i8; 64 * 1024];
            let mut received: u64 = 0;

            loop {
                let n = env
                    .call_method(&input, "read", "([B)I", &[JValue::Object(&jbuf)])
                    .map_err(|e| take_java_exception(env, &format!("InputStream.read failed: {e}")))?
                    .i()
                    .unwrap_or(-1);
                if n <= 0 {
                    break;
                }
                let n_usize = n as usize;
                env.get_byte_array_region(&jbuf, 0, &mut rust_i8_buf[..n_usize])
                    .map_err(|e| format!("get_byte_array_region failed: {e}"))?;
                // SAFETY: i8 and u8 have identical layout and alignment; length is bounded by n_usize.
                let bytes = unsafe {
                    std::slice::from_raw_parts(rust_i8_buf.as_ptr() as *const u8, n_usize)
                };
                writer
                    .write_all(bytes)
                    .map_err(|e| format!("write APK chunk failed: {e}"))?;
                received = received.saturating_add(n as u64);
                APK_DL_RECEIVED.store(received, Ordering::Relaxed);
                if received > MAX_APK_DOWNLOAD_BYTES {
                    return Err("APK 文件超出安全体积上限 (256 MiB)".into());
                }
            }
            writer.flush().map_err(|e| format!("flush APK file failed: {e}"))?;
            Ok(received)
        })();

        let _ = env.call_method(&input, "close", "()V", &[]);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        let _ = env.call_method(&conn, "disconnect", "()V", &[]);
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }

        let received = match stream_result {
            Ok(n) => n,
            Err(err) => {
                let _ = fs::remove_file(&part_path);
                return Err(err);
            }
        };

        if received < 4096 {
            let _ = fs::remove_file(&part_path);
            return Err(format!("下载体积异常 ({received} bytes)"));
        }

        // Verify APK ZIP magic header ("PK") so we never pass a corrupted/HTML payload to installer
        let mut magic = [0u8; 2];
        let valid_magic = fs::File::open(&part_path)
            .and_then(|mut f| f.read_exact(&mut magic))
            .is_ok()
            && magic == [0x50, 0x4B];
        if !valid_magic {
            let _ = fs::remove_file(&part_path);
            return Err("返回的不是有效 APK 文件".into());
        }

        let _ = fs::remove_file(&final_path);
        fs::rename(&part_path, &final_path)
            .map_err(|e| format!("finalize downloaded APK failed: {e}"))?;

        Ok((final_path, received))
    })
}

/// Downloads an APK from a single URL via Android `HttpURLConnection` and launches `install_apk()`.
pub fn download_and_install_apk(url: &str) -> Value {
    let payload = json!([{ "name": "默认线路", "url": url }]).to_string();
    download_and_install_apk_mirrors(&payload)
}

/// Downloads an APK trying a prioritized list of mirrors (`[{ "name", "url" }, ...]`) with fast
/// 6s connect / 15s read failover per mirror, verifies `PK` magic + size, and launches `install_apk()`.
pub fn download_and_install_apk_mirrors(mirrors_json: &str) -> Value {
    let parsed: Vec<(String, String)> = match serde_json::from_str::<Value>(mirrors_json) {
        Ok(Value::Array(arr)) => arr
            .into_iter()
            .filter_map(|item| match item {
                Value::String(u) => Some(("镜像线路".to_string(), u)),
                Value::Object(map) => {
                    let url = map.get("url")?.as_str()?.trim().to_string();
                    let name = map
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("镜像线路")
                        .to_string();
                    (!url.is_empty()).then_some((name, url))
                }
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    };

    if parsed.is_empty() {
        return json!({
            "ok": false,
            "status": "error",
            "error": "未提供有效的 APK 下载镜像地址"
        });
    }

    APK_DL_RECEIVED.store(0, Ordering::Relaxed);
    APK_DL_TOTAL.store(0, Ordering::Relaxed);
    APK_DL_ACTIVE.store(true, Ordering::Relaxed);
    let _active_guard = ApkDownloadActiveGuard;

    let mut errors: Vec<String> = Vec::new();
    for (name, url) in parsed {
        set_apk_dl_mirror(&name);
        match download_apk_from_single_url(&url) {
            Ok((final_path, received)) => {
                APK_DL_ACTIVE.store(false, Ordering::Relaxed);
                let path_str = final_path.to_string_lossy().into_owned();
                let mut install_val = install_apk(&path_str);
                if let Some(obj) = install_val.as_object_mut() {
                    obj.insert("downloadedBytes".into(), json!(received));
                    obj.insert("path".into(), json!(path_str));
                    obj.insert("mirror".into(), json!(name));
                }
                return install_val;
            }
            Err(err) => {
                errors.push(format!("{name}: {err}"));
            }
        }
    }

    json!({
        "ok": false,
        "status": "error",
        "error": format!("所有镜像下载失败（{}）", errors.join("；"))
    })
}
