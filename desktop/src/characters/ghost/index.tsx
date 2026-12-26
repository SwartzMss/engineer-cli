import { Eyes } from "../Eyes";

export default function Ghost() {
  return <>
    <path fill="#c6dcff" d="M17 62Q19 16 64 16t46 51q0 21 10 34 4 10-11 10l-15-6q-12 21-28 3-15 19-32 0-27 16-25-2 9-20 8-44Z"/>
    <path fill="#fcfdff" stroke="none" d="M20 61Q23 20 63 19q33 1 37 44 1 36-27 37l-9-5q-13 15-27 2l-18 5Z"/>
    <path fill="#fff" d="M29 88q-21-24-23-4 1 9 15 14m77-10q21-24 23-4-1 9-15 14"/>
    <Eyes y={58} gap={20} color="#423872"/>
    <path fill="#ad83f1" strokeWidth="3" d="M57 67q7-3 14 0-5 16-14 0Z"/>
    <path stroke="#ffb4c5" strokeWidth="6" d="M31 70h6m54 0h6"/>
    <path className="star" fill="#ffcf61" strokeWidth="3" d="m87 6 6 11 12 1-9 9 2 12-11-6-11 6 2-12-9-9 12-1Z"/>
  </>;
}
