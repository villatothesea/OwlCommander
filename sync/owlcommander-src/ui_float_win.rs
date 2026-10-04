//! Floating in-app window chrome helpers (titlebar + close, 8-edge resize).
//! Pure geometry/state — render chrome in the host with these helpers.

// Floating-window scaffold used incrementally.
#![allow(dead_code)]

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResizeEdge {
    N,
    S,
    E,
    W,
    NE,
    NW,
    SE,
    SW,
}

impl ResizeEdge {
    pub fn cursor_hint(self) -> &'static str {
        match self {
            Self::N | Self::S => "ns-resize",
            Self::E | Self::W => "ew-resize",
            Self::NE | Self::SW => "nesw-resize",
            Self::NW | Self::SE => "nwse-resize",
        }
    }
}

pub const TITLEBAR_H: f32 = 32.0;
pub const EDGE: f32 = 6.0;
pub const MIN_W: f32 = 420.0;
pub const MIN_H: f32 = 320.0;

#[derive(Clone, Debug)]
pub struct FloatWin {
    pub title: String,
    pub open: bool,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub dragging: bool,
    pub drag_ox: f32,
    pub drag_oy: f32,
    pub resizing: Option<ResizeEdge>,
    pub resize_start_x: f32,
    pub resize_start_y: f32,
    pub resize_orig_x: f32,
    pub resize_orig_y: f32,
    pub resize_orig_w: f32,
    pub resize_orig_h: f32,
}

impl FloatWin {
    pub fn new(title: impl Into<String>, w: f32, h: f32) -> Self {
        Self {
            title: title.into(),
            open: false,
            x: 80.0,
            y: 60.0,
            w,
            h,
            dragging: false,
            drag_ox: 0.0,
            drag_oy: 0.0,
            resizing: None,
            resize_start_x: 0.0,
            resize_start_y: 0.0,
            resize_orig_x: 0.0,
            resize_orig_y: 0.0,
            resize_orig_w: w,
            resize_orig_h: h,
        }
    }

    pub fn open_centered(&mut self, viewport_w: f32, viewport_h: f32) {
        self.open = true;
        self.x = ((viewport_w - self.w) * 0.5).max(8.0);
        self.y = ((viewport_h - self.h) * 0.5).max(8.0);
        self.dragging = false;
        self.resizing = None;
    }

    pub fn close(&mut self) {
        self.open = false;
        self.dragging = false;
        self.resizing = None;
    }

    /// Hit-test local coords (relative to window top-left) for resize edge.
    pub fn hit_resize(&self, lx: f32, ly: f32) -> Option<ResizeEdge> {
        let e = EDGE;
        let near_l = lx <= e;
        let near_r = lx >= self.w - e;
        let near_t = ly <= e;
        let near_b = ly >= self.h - e;
        match (near_t, near_b, near_l, near_r) {
            (true, _, true, _) => Some(ResizeEdge::NW),
            (true, _, _, true) => Some(ResizeEdge::NE),
            (_, true, true, _) => Some(ResizeEdge::SW),
            (_, true, _, true) => Some(ResizeEdge::SE),
            (true, _, _, _) => Some(ResizeEdge::N),
            (_, true, _, _) => Some(ResizeEdge::S),
            (_, _, true, _) => Some(ResizeEdge::W),
            (_, _, _, true) => Some(ResizeEdge::E),
            _ => None,
        }
    }

    pub fn begin_drag(&mut self, mouse_x: f32, mouse_y: f32) {
        self.dragging = true;
        self.resizing = None;
        self.drag_ox = mouse_x - self.x;
        self.drag_oy = mouse_y - self.y;
    }

    pub fn begin_resize(&mut self, edge: ResizeEdge, mouse_x: f32, mouse_y: f32) {
        self.resizing = Some(edge);
        self.dragging = false;
        self.resize_start_x = mouse_x;
        self.resize_start_y = mouse_y;
        self.resize_orig_x = self.x;
        self.resize_orig_y = self.y;
        self.resize_orig_w = self.w;
        self.resize_orig_h = self.h;
    }

    pub fn on_mouse_move(&mut self, mouse_x: f32, mouse_y: f32) {
        if self.dragging {
            self.x = (mouse_x - self.drag_ox).max(0.0);
            self.y = (mouse_y - self.drag_oy).max(0.0);
            return;
        }
        let Some(edge) = self.resizing else {
            return;
        };
        let dx = mouse_x - self.resize_start_x;
        let dy = mouse_y - self.resize_start_y;
        let mut x = self.resize_orig_x;
        let mut y = self.resize_orig_y;
        let mut w = self.resize_orig_w;
        let mut h = self.resize_orig_h;
        match edge {
            ResizeEdge::E => w = (self.resize_orig_w + dx).max(MIN_W),
            ResizeEdge::W => {
                let nw = (self.resize_orig_w - dx).max(MIN_W);
                x = self.resize_orig_x + (self.resize_orig_w - nw);
                w = nw;
            }
            ResizeEdge::S => h = (self.resize_orig_h + dy).max(MIN_H),
            ResizeEdge::N => {
                let nh = (self.resize_orig_h - dy).max(MIN_H);
                y = self.resize_orig_y + (self.resize_orig_h - nh);
                h = nh;
            }
            ResizeEdge::SE => {
                w = (self.resize_orig_w + dx).max(MIN_W);
                h = (self.resize_orig_h + dy).max(MIN_H);
            }
            ResizeEdge::SW => {
                let nw = (self.resize_orig_w - dx).max(MIN_W);
                x = self.resize_orig_x + (self.resize_orig_w - nw);
                w = nw;
                h = (self.resize_orig_h + dy).max(MIN_H);
            }
            ResizeEdge::NE => {
                w = (self.resize_orig_w + dx).max(MIN_W);
                let nh = (self.resize_orig_h - dy).max(MIN_H);
                y = self.resize_orig_y + (self.resize_orig_h - nh);
                h = nh;
            }
            ResizeEdge::NW => {
                let nw = (self.resize_orig_w - dx).max(MIN_W);
                x = self.resize_orig_x + (self.resize_orig_w - nw);
                w = nw;
                let nh = (self.resize_orig_h - dy).max(MIN_H);
                y = self.resize_orig_y + (self.resize_orig_h - nh);
                h = nh;
            }
        }
        self.x = x.max(0.0);
        self.y = y.max(0.0);
        self.w = w;
        self.h = h;
    }

    pub fn end_pointer(&mut self) {
        self.dragging = false;
        self.resizing = None;
    }
}
