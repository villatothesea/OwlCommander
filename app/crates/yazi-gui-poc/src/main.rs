mod broker;
mod shell_drag;
mod thumbnail_cache;

use broker::WindowsComBroker;
use gpui_kit::component::button::Button;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::scroll::{ScrollableElement, ScrollbarAxis};
use gpui_kit::component::*;
use gpui_kit::*;
use std::{fs, path::PathBuf, rc::Rc};

struct Poc {
    drag_fixture: PathBuf,
    drop_summary: String,
    address: Entity<InputState>,
    search: Entity<InputState>,
    bulk_rename: Entity<InputState>,
    large_list_sizes: Rc<Vec<gpui_kit::Size<Pixels>>>,
    large_list_scroll: VirtualListScrollHandle,
}

impl Render for Poc {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .p_4()
            .flex_col()
            .gap_2()
            .child("YaziGPUI phase-A drag/drop POC")
            .child(format!("External drop: {}", self.drop_summary))
            .child("IME probe: address bar")
            .child(Input::new(&self.address).id("ime-address"))
            .child("IME probe: search")
            .child(Input::new(&self.search).id("ime-search"))
            .child("IME probe: bulk rename pattern")
            .child(Input::new(&self.bulk_rename).id("ime-bulk-rename"))
            .child(
                div()
                    .id("outbound-file-drag")
                    .p_4()
                    .w(px(640.))
                    .border_1()
                    .border_color(rgb(0x2563eb))
                    .bg(rgb(0xdbeafe))
                    .text_color(rgb(0x1d4ed8))
                    .cursor_pointer()
                    .child("Drag out drag-fixture.txt: hold this card, drop it onto Explorer. Esc cancels; Ctrl/Shift/Alt request copy/move/link.")
                    .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, _| {
                        if let Err(error) = shell_drag::drag_file(this.drag_fixture.as_path()) {
                            log::error!("outbound Explorer drag failed: {error:#}");
                        }
                    })),
            )
            .child(
                Button::new("jump-to-last-virtual-row")
                    .label("Jump to virtual-list row 99999")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.large_list_scroll
                            .scroll_to_item(99_999, ScrollStrategy::Top);
                        cx.notify();
                    })),
            )
            .child("100,000 row virtualization probe (hover the box and scroll)")
            .child(
                div().w(px(640.)).h(px(220.)).relative().child(
                    v_flex()
                        .id("large-file-viewport-frame")
                        .size_full()
                        .child(
                            gpui_kit::base::v_virtual_list(
                                cx.entity(),
                                "large-file-viewport",
                                self.large_list_sizes.clone(),
                                |_, range, _, _| {
                                    range
                                        .map(|index| {
                                            div()
                                                .id(("virtual-file-row", index))
                                                .h(px(20.))
                                                .child(format!("Fixture file {index:06}"))
                                        })
                                        .collect()
                                },
                            )
                            .track_scroll(&self.large_list_scroll)
                            .border_1()
                            .border_color(rgb(0x64748b)),
                        )
                        .scrollbar(&self.large_list_scroll, ScrollbarAxis::Vertical),
                ),
            )
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                this.drop_summary = paths
                    .0
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ");
                if this.drop_summary.is_empty() {
                    this.drop_summary = "empty payload".into();
                }
                cx.notify();
            }))
    }
}

fn main() {
    let broker = WindowsComBroker::start().expect("start Windows COM broker");
    broker
        .ping()
        .expect("verify Windows COM broker responsiveness");

    gpui_kit::application().run(|cx| {
        gpui_kit::init(cx);

        cx.spawn(async move |cx| {
            cx.open_window(WindowOptions::default(), |window, cx| {
                let drag_fixture = create_drag_fixture()
                    .expect("create ordinary file fixture for outbound Explorer drag");
                let view = cx.new(|cx| Poc {
                    drag_fixture,
                    drop_summary: "waiting for Explorer drop".into(),
                    address: cx.new(|cx| {
                        InputState::new(window, cx).placeholder(
                            "Paste or compose a path: \u{6587}\u{4ef6}\u{5939}/Emoji/العربية",
                        )
                    }),
                    search: cx.new(|cx| {
                        InputState::new(window, cx).placeholder("Compose a search query")
                    }),
                    bulk_rename: cx.new(|cx| {
                        InputState::new(window, cx).placeholder("Compose a rename pattern")
                    }),
                    large_list_sizes: Rc::new(vec![size(px(640.), px(20.)); 100_000]),
                    large_list_scroll: VirtualListScrollHandle::new(),
                });
                cx.new(|cx| Root::new(view, window, cx).bg(cx.theme().background))
            })
            .expect("open YaziGPUI POC window");
        })
        .detach();
    });

    // `run` returns after the final GPUI window closes, so the broker receives a
    // deterministic shutdown instead of surviving the UI process.
    broker.shutdown().expect("stop Windows COM broker");
}

fn create_drag_fixture() -> std::io::Result<PathBuf> {
    let directory = std::env::temp_dir().join("YaziGPUI-phase-a");
    fs::create_dir_all(&directory)?;
    let fixture = directory.join("drag-fixture.txt");
    fs::write(
        &fixture,
        "YaziGPUI Phase-A Explorer drag-and-drop fixture. Safe to copy, move, link, or delete.",
    )?;
    Ok(fixture)
}
