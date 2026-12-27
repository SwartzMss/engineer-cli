import { availableMonitors, getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import type { CharacterId } from "./characters";
import { placement, petSide, type PetSize } from "./placement";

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

type Appearance = {character:CharacterId; size:PetSize; compact:boolean|null; sound?:boolean};
export async function setupPet(showAppearance:(character:CharacterId, sound:boolean)=>void) {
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

  let lastSide = 0;
  async function apply(prefs:Appearance) {
    showAppearance(prefs.character, prefs.sound !== false);
    const next = prefs.compact ?? compact;
    const side = petSide(prefs.size, next);
    if (side === lastSide) return;
    const target = point && placement(point, await availableMonitors(), side);
    await pet.setSize(new LogicalSize(side, side));
    if (target) await pet.setPosition(new PhysicalPosition(target.x, target.y));
    else await pet.center();
    compact = next;
    lastSide = side;
    const { x, y } = await pet.outerPosition();
    point = { x, y };
    save();
  }

  try {
    let pending = Promise.resolve();
    const queue = (prefs:Appearance) => {
      pending = pending.then(() => apply(prefs)).catch(console.error);
      return pending;
    };
    await pet.listen<Appearance>("pet-appearance", ({payload}) => queue(payload));
    await queue(await invoke<Appearance>("preferences"));
    await pet.onMoved(({ payload: { x, y } }) => {
      point = { x, y };
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 180);
    });
    window.addEventListener("pagehide", save);
  } finally {
    await invoke("pet_ready");
  }
}
