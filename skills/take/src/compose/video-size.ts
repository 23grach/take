type Size = [number, number];

export interface Stage {
  size: Size;
  output: Size;
}

const divided = (size: Size, by: number) => size.map((n) => Math.round((n / by) * 1e6) / 1e6) as Size;

export function atResolution({ size, output }: Stage, resolution?: Size): Stage {
  if (!resolution) return { size, output };
  return { size: divided(resolution, Math.min(...resolution) / Math.min(...size)), output: resolution };
}

export function wholeInside({ size, output }: Stage, resolution?: Size): Stage {
  if (!resolution) return { size, output };
  return { size: divided(resolution, Math.min(resolution[0] / size[0], resolution[1] / size[1])), output: resolution };
}

export const scaleOf = ({ size, output }: Stage) => output[0] / size[0];
