import { mount, View } from "nsh";
import { OwlCommanderApp } from "../App";
import { tokens } from "../src/state";
import { initWebDemoFixtures } from "./mockFixtures";
import { applyInitialOptionsFromHash, Storyboard } from "./Storyboard";

initWebDemoFixtures();
applyInitialOptionsFromHash();

function DemoFrame() {
  return (
    <View
      testID="demo-frame"
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        backgroundColor: tokens().bg,
      }}
    >
      <OwlCommanderApp />
      <Storyboard />
    </View>
  );
}

mount(DemoFrame);
