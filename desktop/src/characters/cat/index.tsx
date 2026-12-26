import { Eyes } from "../Eyes";

export default function Cat() {
  return <>
    <path className="tail" fill="none" stroke="#424980" strokeWidth="10" d="M83 103q39 10 31-22"/>
    <path fill="#aea8ff" d="M42 79q-15 41 4 41l18-5 17 5q20 0 5-41Z"/>
    <path fill="#fff" d="M45 93h38l-7 17H52Z"/>
    <g className="ears">
      <path fill="#9288f6" d="M19 54 16 16q0-11 10-6l25 19h26l25-19q10-5 10 6l-3 38"/>
      <path stroke="none" fill="#ffc6ed" d="M26 38V21l16 13m60 4V21L86 34"/>
    </g>
    <rect x="12" y="30" width="104" height="62" rx="30" fill="#e9e6ff"/>
    <path fill="#30305b" d="M23 59q0-14 18-14h46q18 0 18 15 0 21-41 21T23 59Z"/>
    <Eyes y={61} gap={21} color="#6ef4ed"/>
    <path stroke="#fea7ce" fill="none" strokeWidth="3" d="M56 67q4 6 8 0 4 6 8 0"/>
    <path stroke="#948ae3" d="m56 36 3 4m13-4-3 4"/>
    <path fill="#7affe7" d="M6 52h11v20H6zM111 52h11v20h-11z"/>
    <path stroke="#6558bc" strokeWidth="3" d="M58 100h12"/>
  </>;
}
