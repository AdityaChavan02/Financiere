/** What the main page and the reading worker say to each other. */
export type TierId = "tiny" | "small" | "medium";

export interface Fragment {
  text: string;
  box: { x: number; y: number; w: number; h: number };
  confidence: number;
}

export type ToWorker =
  | { type: "init"; tier: TierId; base: string }
  | { type: "read"; id: number; image: ImageBitmap };

export type FromWorker =
  | { type: "status"; phase: "loading" | "ready" | "reading"; detail?: string }
  | {
      type: "result";
      id: number;
      fragments: Fragment[];
      width: number;
      height: number;
      ms: number;
      provider: string;
    }
  | { type: "error"; id?: number; code: "models-missing" | "runtime"; message: string };
