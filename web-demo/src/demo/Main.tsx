// Web demo entry point.
// Uses dynamic import() so NSH Web runtime & theme initialization finish
// before any OwlCommander module evaluates top-level signals or assets.
void import("./App");
