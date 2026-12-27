import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Robot from "./robot";
import Ninja from "./ninja";
import Cat from "./cat";
import Shiba from "./shiba";
import Ghost from "./ghost";
import Dino from "./dino";
import "./motion.css";

export const characters = {
  robot: { name: "小跃", Art: Robot },
  ninja: { name: "小忍者", Art: Ninja },
  cat: { name: "未来猫", Art: Cat },
  shiba: { name: "小柴犬", Art: Shiba },
  ghost: { name: "小幽灵", Art: Ghost },
  dino: { name: "小恐龙", Art: Dino },
};
export type CharacterId = keyof typeof characters;
export const ids = Object.keys(characters) as CharacterId[];

export function isCharacterId(value: unknown): value is CharacterId {
  return typeof value === "string" && Object.hasOwn(characters, value);
}

export function useCharacter(initial: CharacterId = "robot"): CharacterId {
  const [character, setCharacter] = useState<CharacterId>(initial);
  useEffect(() => {
    let live = true;
    const listener = getCurrentWindow().listen<{ character?: string }>("pet-appearance", ({ payload }) => {
      if (live && isCharacterId(payload?.character)) setCharacter(payload.character);
    });
    void invoke<{ character?: string }>("preferences")
      .then(prefs => { if (live && isCharacterId(prefs?.character)) setCharacter(prefs.character); })
      .catch(() => {});
    return () => {
      live = false;
      void listener.then(stop => stop());
    };
  }, []);
  return character;
}

export function Character({ id, className }: { id: CharacterId; className?: string }) {
  const { Art } = characters[id];
  return <svg aria-hidden="true" className={"character " + id + (className ? " " + className : "")} viewBox="0 0 128 128"
    stroke="#182b42" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
    <Art />
  </svg>;
}
