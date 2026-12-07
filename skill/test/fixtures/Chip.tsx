export interface ChipProps {
  /** The filter's name */
  label: string;
  /** Chip behaviour */
  type?: 'menu' | 'toggle';
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
}

export function Chip({ type = 'menu', label }: ChipProps) {
  return `${type}:${label}`;
}
