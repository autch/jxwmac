// PlayRite の AST。

export type Expr =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "nil" }
  | { k: "var"; scope: "$" | "%"; name: string; key: string }
  /** 配列要素 `$a(1, "x")`。多次元添字は入れ子の配列を順にたどる。 */
  | { k: "index"; target: Expr; args: Expr[] }
  /** 関数呼び出し。括弧なしで書かれた場合 (`rand`、`ErrorCode`) も含む。 */
  | { k: "call"; name: string; key: string; args: Arg[]; line: number }
  | { k: "unary"; op: "-" | "not"; e: Expr }
  | { k: "binary"; op: BinOp; l: Expr; r: Expr }
  /** 配列リテラル `{1, , "a", {2}}`。空要素は null (NIL)。 */
  | { k: "array"; items: (Expr | null)[] };

export type BinOp =
  | "or" | "and"
  | "=" | "<>" | "<" | ">" | "<=" | ">=" | "like" | "in"
  | "&" | "+" | "-" | "mod" | "div" | "*" | "/" | "^";

/** 引数。省略された位置引数は expr = null。 */
export type Arg =
  | { k: "pos"; expr: Expr | null }
  | { k: "named"; name: string; key: string; expr: Expr };

/** 代入先: 変数・配列要素、または関数の戻り値 (関数名への代入)。 */
export type LValue =
  | Extract<Expr, { k: "var" }>
  | Extract<Expr, { k: "index" }>
  | { k: "result"; name: string; key: string };

export type CaseItem =
  | { k: "value"; e: Expr }
  | { k: "range"; lo: Expr; hi: Expr }
  | { k: "is"; op: "=" | "<>" | "<" | ">" | "<=" | ">="; e: Expr };

export type LoopKind = "do" | "for" | "foreach";

export type Stmt = { line: number } & (
  | { k: "assign"; targets: LValue[]; e: Expr }
  | { k: "call"; name: string; key: string; args: Arg[] }
  | { k: "if"; branches: { cond: Expr; body: Stmt[] }[]; else: Stmt[] | null }
  | { k: "select"; e: Expr; cases: { items: CaseItem[]; body: Stmt[] }[]; else: Stmt[] | null }
  | { k: "for"; v: LValue; from: Expr; to: Expr; step: Expr | null; body: Stmt[] }
  | { k: "foreach"; v: LValue; e: Expr; body: Stmt[] }
  | {
      k: "do";
      pre: { until: boolean; e: Expr } | null;
      post: { until: boolean; e: Expr } | null;
      body: Stmt[];
    }
  | { k: "exit"; what: LoopKind | "sub" | "function" }
  | { k: "continue"; what: LoopKind }
  | { k: "stop" }
  | { k: "end" }
);

export type Proc = {
  kind: "sub" | "function";
  name: string;
  key: string;
  params: Extract<Expr, { k: "var" }>[];
  body: Stmt[];
  line: number;
};

export type Program = {
  main: Stmt[];
  procs: Map<string, Proc>;
};
