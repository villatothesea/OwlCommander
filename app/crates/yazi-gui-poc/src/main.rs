mod broker;

use broker::WindowsComBroker;
use gpui_kit::component::*;
use gpui_kit::*;

struct Poc;

impl Render for Poc {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .items_center()
            .justify_center()
            .child("YaziGPUI baseline POC")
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
                let view = cx.new(|_| Poc);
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
