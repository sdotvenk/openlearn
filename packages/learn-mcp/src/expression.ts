export type Expression =
  | { type: "number"; value: number }
  | { type: "name"; name: string }
  | { type: "unary"; operator: "-" | "+"; operand: Expression }
  | { type: "binary"; operator: "+" | "-" | "*" | "/" | "^"; left: Expression; right: Expression }
  | { type: "call"; name: string; args: Expression[] }

const UNARY_FUNCTIONS: Record<string, (value: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log,
  log10: Math.log10, log2: Math.log2, sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, sign: Math.sign,
}

const VARIADIC_FUNCTIONS: Record<string, (...values: number[]) => number> = { min: Math.min, max: Math.max }

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }

type Token = { kind: "number"; value: number } | { kind: "name"; value: string } | { kind: "symbol"; value: string }

export class ExpressionError extends Error {}

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < source.length) {
    const char = source.charAt(index)
    if (/\s/.test(char)) {
      index++
      continue
    }
    const number = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(source.slice(index))
    if (number) {
      tokens.push({ kind: "number", value: Number(number[0]) })
      index += number[0].length
      continue
    }
    const name = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(source.slice(index))
    if (name) {
      tokens.push({ kind: "name", value: name[0] })
      index += name[0].length
      continue
    }
    if (char === "*" && source.charAt(index + 1) === "*") {
      tokens.push({ kind: "symbol", value: "^" })
      index += 2
      continue
    }
    if ("+-*/^(),".includes(char)) {
      tokens.push({ kind: "symbol", value: char })
      index++
      continue
    }
    throw new ExpressionError(`Unexpected character ${JSON.stringify(char)} at position ${index + 1}.`)
  }
  return tokens
}

export function parseExpression(source: string): Expression {
  const tokens = tokenize(source)
  let position = 0
  const peek = () => tokens.at(position)
  const isSymbol = (value: string) => {
    const token = peek()
    return token?.kind === "symbol" && token.value === value
  }
  const expect = (value: string) => {
    if (!isSymbol(value)) throw new ExpressionError(`Expected ${JSON.stringify(value)}.`)
    position++
  }
  const startsOperand = () => {
    const token = peek()
    return token !== undefined && (token.kind !== "symbol" || token.value === "(")
  }

  function additive(): Expression {
    let left = multiplicative()
    while (isSymbol("+") || isSymbol("-")) {
      const operator = isSymbol("+") ? "+" : "-"
      position++
      left = { type: "binary", operator, left, right: multiplicative() }
    }
    return left
  }

  function multiplicative(): Expression {
    let left = unary()
    while (true) {
      if (isSymbol("*") || isSymbol("/")) {
        const operator = isSymbol("*") ? "*" : "/"
        position++
        left = { type: "binary", operator, left, right: unary() }
      } else if (startsOperand()) {
        left = { type: "binary", operator: "*", left, right: power() }
      } else {
        return left
      }
    }
  }

  function unary(): Expression {
    if (isSymbol("-") || isSymbol("+")) {
      const operator = isSymbol("-") ? "-" : "+"
      position++
      return { type: "unary", operator, operand: unary() }
    }
    return power()
  }

  function power(): Expression {
    const base = primary()
    if (isSymbol("^")) {
      position++
      return { type: "binary", operator: "^", left: base, right: unary() }
    }
    return base
  }

  function primary(): Expression {
    const token = peek()
    if (!token) throw new ExpressionError("The expression ended early.")
    if (token.kind === "number") {
      position++
      return { type: "number", value: token.value }
    }
    if (token.kind === "name") {
      position++
      const name = token.value.toLowerCase() in UNARY_FUNCTIONS || token.value.toLowerCase() in VARIADIC_FUNCTIONS ? token.value.toLowerCase() : token.value
      if (isSymbol("(")) {
        if (!(name in UNARY_FUNCTIONS) && !(name in VARIADIC_FUNCTIONS)) throw new ExpressionError(`Unknown function ${JSON.stringify(token.value)}.`)
        position++
        const args = [additive()]
        while (isSymbol(",")) {
          position++
          args.push(additive())
        }
        expect(")")
        if (name in UNARY_FUNCTIONS && args.length !== 1) throw new ExpressionError(`${name} takes one argument.`)
        return { type: "call", name, args }
      }
      return { type: "name", name }
    }
    if (token.value === "(") {
      position++
      const inner = additive()
      expect(")")
      return inner
    }
    throw new ExpressionError(`Unexpected ${JSON.stringify(token.value)}.`)
  }

  const expression = additive()
  if (position < tokens.length) throw new ExpressionError(`Unexpected ${JSON.stringify(tokens.at(position)?.value)} after the expression.`)
  return expression
}

export function expressionNames(expression: Expression): Set<string> {
  const names = new Set<string>()
  const visit = (node: Expression) => {
    if (node.type === "name") names.add(node.name)
    else if (node.type === "unary") visit(node.operand)
    else if (node.type === "binary") {
      visit(node.left)
      visit(node.right)
    } else if (node.type === "call") node.args.forEach(visit)
  }
  visit(expression)
  return names
}

export function checkExpression(source: string, allowed: Iterable<string>): string | null {
  try {
    const known = new Set(["x", ...Object.keys(CONSTANTS), ...allowed])
    for (const name of expressionNames(parseExpression(source))) {
      if (!known.has(name)) return `Unknown name ${JSON.stringify(name)} in ${JSON.stringify(source)}; use x, pi, e or a declared parameter.`
    }
    return null
  } catch (error) {
    return `${error instanceof Error ? error.message : String(error)} (in ${JSON.stringify(source)})`
  }
}

export function evaluate(expression: Expression, scope: Record<string, number>): number {
  switch (expression.type) {
    case "number":
      return expression.value
    case "name": {
      const value = scope[expression.name] ?? CONSTANTS[expression.name]
      return value === undefined ? Number.NaN : value
    }
    case "unary": {
      const value = evaluate(expression.operand, scope)
      return expression.operator === "-" ? -value : value
    }
    case "binary": {
      const left = evaluate(expression.left, scope)
      const right = evaluate(expression.right, scope)
      if (expression.operator === "+") return left + right
      if (expression.operator === "-") return left - right
      if (expression.operator === "*") return left * right
      if (expression.operator === "/") return left / right
      return left ** right
    }
    case "call": {
      const args = expression.args.map((arg) => evaluate(arg, scope))
      const unaryFunction = UNARY_FUNCTIONS[expression.name]
      if (unaryFunction) return unaryFunction(args.at(0) ?? Number.NaN)
      const variadic = VARIADIC_FUNCTIONS[expression.name]
      return variadic ? variadic(...args) : Number.NaN
    }
  }
}

export function expressionsEquivalent(left: string, right: string, variables: string[] = ["x"], samples = 24): boolean {
  const first = parseExpression(left)
  const second = parseExpression(right)
  let compared = 0
  for (let index = 0; index < samples * 4 && compared < samples; index++) {
    const scope: Record<string, number> = {}
    for (const name of variables) scope[name] = Math.sin(index * 12.9898 + name.length * 78.233) * 7.3
    const a = evaluate(first, scope)
    const b = evaluate(second, scope)
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    compared++
    if (Math.abs(a - b) > 1e-7 * Math.max(1, Math.abs(a), Math.abs(b))) return false
  }
  return compared > 0
}
