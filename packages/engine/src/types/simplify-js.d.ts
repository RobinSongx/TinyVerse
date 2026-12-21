declare module 'simplify-js' {
  export interface Point2D {
    x: number;
    y: number;
  }
  export default function simplify<T extends Point2D>(
    points: T[],
    tolerance?: number,
    highestQuality?: boolean,
  ): T[];
}
