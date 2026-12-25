import { effect, signal } from "nsh";
import type { JSX } from "nsh";

function MountedLazy<T extends Record<string, unknown>>(props: {
  mod: T;
  render: (mod: T) => JSX.Element;
}) {
  return props.render(props.mod);
}

export function LazyGate<T extends Record<string, unknown>>(props: {
  when: () => boolean;
  load: () => Promise<T>;
  render: (mod: T) => JSX.Element;
}) {
  const loaded = signal<T | null>(null);
  let loading = false;

  effect(() => {
    if (!props.when() || loaded() !== null || loading) return;
    loading = true;
    props
      .load()
      .then((mod) => {
        loaded.set(mod);
      })
      .catch(() => {
        loading = false;
      });
  });

  return (
    <If when={loaded() !== null}>
      <MountedLazy mod={loaded()!} render={props.render} />
    </If>
  );
}
