export default function Robot() {
  return <>
    <path d="M64 36V18" />
    <circle cx="64" cy="13" r="8" fill="#ffba54" />
    <path fill="#50d7bd" d="M32 97v11q0 16 17 10l7-8h16l7 8q17 6 17-10V97" />
    <path fill="#93f4d6" d="M13 70Q13 29 54 29h20q41 0 41 41 0 38-41 38H54Q13 108 13 70Z" />
    <rect x="24" y="47" width="80" height="48" rx="23" fill="#14263b" />
    <path stroke="#fff" fill="none" strokeWidth="3" d="M58 77q6 7 12 0" />
    <path stroke="#ffb581" d="M35 79h5m48 0h5" />
    <path stroke="#fff" fill="none" d="M30 46q6-8 18-9" />
    <path className="eyes" stroke="#abffe8" strokeWidth="8" d="M45 64v10m38-10v10" />
    <path className="closed" stroke="#abffe8" d="M40 70h10m28 0h10" />
    <circle className="signal" cx="64" cy="13" r="6" fill="#ffefab" stroke="none" />
  </>;
}
