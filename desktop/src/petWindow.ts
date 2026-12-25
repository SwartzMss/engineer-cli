import { availableMonitors, getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { placement } from "./placement";

const key = "pet.layout.v1";
type Point = { x: number; y: number };
type Layout = { compact: boolean; point?: Point };

export function load(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return { compact: saved?.compact === true, point: saved?.point };
  } catch {
    return { compact: false };
  }
}

export async function setupPet() {
  const pet = getCurrentWindow();
  let { compact, point } = load();

  let timer: number;
  function save() {
    window.clearTimeout(timer);
    try {
      localStorage.setItem(key, JSON.stringify({ compact, point }));
    } catch (error) {
      console.warn("无法保存小跃的位置", error);
    }
  }

  async function apply(next: boolean) {
    const side = next ? 52 : 108;
    const target = point && placement(point, await availableMonitors(), side);
    await pet.setSize(new LogicalSize(side, side));
    if (target) await pet.setPosition(new PhysicalPosition(target.x, target.y));
    else await pet.center();
    compact = next;
    const { x, y } = await pet.outerPosition();
    point = { x, y };
    save();
  }

  try {
    const prefs = await invoke<{compact:boolean|null}>("preferences");
    await apply(prefs.compact ?? compact);
    await pet.onMoved(({ payload: { x, y } }) => {
      point = { x, y };
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 180);
    });
    window.addEventListener("pagehide", save);
    let pending = Promise.resolve();
    await pet.listen<boolean>("pet-mode", ({ payload }) => {
      pending = pending.then(() => apply(payload)).catch(console.error);
    });
  } finally {
    await invoke("pet_ready");
  }
}
