export default function Robot() {
  return <>
    <image href={new URL("../../pet.svg",import.meta.url).href} width="128" height="128"/>
    <path stroke="none" fill="#14263b" d="M39 58h12v21H39zM77 58h12v21H77z"/>
    <path className="eyes" stroke="#abffe8" strokeWidth="8" d="M45 64v10m38-10v10"/>
    <path className="closed" stroke="#abffe8" d="M40 70h10m28 0h10"/>
    <circle className="signal" cx="64" cy="13" r="6" fill="#ffefab" stroke="none"/>
  </>;
}
