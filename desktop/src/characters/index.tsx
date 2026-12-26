import Robot from "./robot";
import Ninja from "./ninja";
import Cat from "./cat";
import Shiba from "./shiba";
import Ghost from "./ghost";
import Dino from "./dino";
import "./motion.css";

export const characters = {
  robot: { name:"小跃", Art:Robot },
  ninja: { name:"小忍者", Art:Ninja },
  cat: { name:"未来猫", Art:Cat },
  shiba: { name:"小柴犬", Art:Shiba },
  ghost: { name:"小幽灵", Art:Ghost },
  dino: { name:"小恐龙", Art:Dino },
};
export type CharacterId = keyof typeof characters;
export const ids = Object.keys(characters) as CharacterId[];

export function Character({id}: {id:CharacterId}) {
  const {Art} = characters[id];
  return <svg aria-hidden="true" className={"character " + id} viewBox="0 0 128 128"
    stroke="#182b42" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
    <Art />
  </svg>;
}
