type Point = { x: number; y: number };
type Screen = {
  scaleFactor: number;
  workArea: { position: Point; size: { width: number; height: number } };
};

export function placement(point: Point, screens: Screen[], side: number): Point | null {
  if (!Number.isInteger(point?.x) || !Number.isInteger(point?.y)) return null;
  for (const { scaleFactor, workArea: { position, size } } of screens) {
    const right = position.x + size.width;
    const bottom = position.y + size.height;
    if (point.x < position.x || point.x >= right || point.y < position.y || point.y >= bottom) continue;
    const pixels = Math.ceil(side * scaleFactor);
    return {
      x: Math.max(position.x, Math.min(point.x, right - pixels)),
      y: Math.max(position.y, Math.min(point.y, bottom - pixels)),
    };
  }
  return null;
}

export const sizes = { small:[84,42], medium:[108,52], large:[144,68] } as const;
export type PetSize = keyof typeof sizes;
export function petSide(size:PetSize, compact:boolean) {
  return sizes[size][compact ? 1 : 0];
}
