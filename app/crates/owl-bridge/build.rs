fn main() {
    println!("cargo:rerun-if-changed=owl-bridge.rc");
    println!("cargo:rerun-if-changed=assets/owl-logo.ico");
    #[cfg(windows)]
    {
        let _ = embed_resource::compile("owl-bridge.rc", embed_resource::NONE).manifest_optional();
    }
}
