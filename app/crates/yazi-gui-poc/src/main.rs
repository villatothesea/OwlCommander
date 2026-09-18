mod broker;
mod thumbnail_cache;

use broker::WindowsComBroker;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::*;
use gpui_kit::*;
use std::{path::PathBuf, rc::Rc};

struct Poc {
    outbound_path: PathBuf,
    drop_summary: String,
    address: Entity<InputState>,
    search: Entity<InputState>,
    bulk_rename: Entity<InputState>,
    large_list_sizes: Rc<Vec<gpui_kit::Size<Pixels>>>,
}

impl Render for Poc {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .items_center()
            .justify_center()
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
                    .p_3()
                    .border_1()
                    .child("Drag this tile into Explorer")
                    .on_drag(self.outbound_path.clone(), |_, _, _, cx| cx.new(|_| Empty))
                    .external_drag_payload(|path: &PathBuf, _, _| {
                        Some(ExternalDragPayload::Files(FileDragPaths::new([(
                            path.clone(),
                            false,
                        )])))
                    }),
            )
            .child("100,000 row virtualization probe")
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
                .h(px(180.)),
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
                let outbound_path = std::env::current_exe()
                    .expect("resolve POC executable for outbound drag payload");
                let view = cx.new(|cx| Poc {
                    outbound_path,
                    drop_summary: "waiting for Explorer drop".into(),
                    address: cx.new(|cx| {
                        InputState::new(window, cx)
                            .placeholder("Paste or compose a path: 文件夹/Emoji/العربية")
                    }),
                    search: cx.new(|cx| {
                        InputState::new(window, cx).placeholder("Compose a search query")
                    }),
                    bulk_rename: cx.new(|cx| {
                        InputState::new(window, cx).placeholder("Compose a rename pattern")
                    }),
                    large_list_sizes: Rc::new(vec![size(px(640.), px(20.)); 100_000]),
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
