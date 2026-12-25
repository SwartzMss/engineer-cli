import { Eyes } from "../Eyes";

export default function Dino() {
  return <>
    <path className="tail" fill="#66c995" d="M50 86Q21 105 10 77q-5-4-5 5 1 32 45 30Z"/>
    <path fill="#ffb55d" d="m20 72-13-9 15-11-8-16 18-3 1-17 18 6L64 7l14 15-21 47Z"/>
    <path fill="#82dd91" d="M22 64q0-43 40-43 35 0 40 33 16 29-21 34l10 24q4 13-24 6l-12-2q-26 8-25-4Z"/>
    <path fill="#ffefb8" stroke="none" d="M51 113q-5-29 18-29l17 30Z"/>
    <path stroke="#409c6f" d="m33 81 3 1m-1-36 3-2m6-7 2-1"/>
    <Eyes y={54} gap={20}/>
    <path fill="#bdf2a6" d="M56 76q1-13 18-13h25q15 0 14 13 0 16-27 16T56 76Z"/>
    <path strokeWidth="4" d="M89 72v1m12-1v1"/>
    <path fill="none" strokeWidth="3" d="M76 80q7 5 14 0"/>
    <path fill="#82dd91" d="M36 86q17 1 13 10-3 6-14 1"/>
    <path fill="#82dd91" d="M32 111q14-10 22 5l-1 4H32Zm39 4q11-10 19 0v5H71Z"/>
    <path className="flame" fill="#ffb33e" stroke="#d85427" strokeWidth="3" d="M99 93q23-6 21-23 15 27-13 33l7-8Z"/>
  </>;
}
