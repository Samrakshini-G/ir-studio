/**
 * Module 4D test suite. Every program is analyzed by the real Module 1/2 pipeline; nothing is hand-built IR.
 * `phases` is the SAME operation script applied to all four compared approaches.
 */
export const TEST_CASES = Object.freeze([
  {
    id: 'simple-arithmetic', title: 'Simple arithmetic expressions', category: 'Simple arithmetic',
    description: 'Short straight-line arithmetic with few temporaries.',
    source: `int main() {
    int a = 7;
    int b = 3;
    int c = a * b + a - b;
    return c;
}
`,
    phases: [
      { steps: [{ op: 'analyze', repeat: 3 }, { op: 'dependency', repeat: 1 }] },
      { steps: [{ op: 'analyze', repeat: 3 }] },
    ],
  },
  {
    id: 'many-temporaries', title: 'Many temporary references', category: 'Many temporaries',
    description: 'One large expression: every sub-expression becomes a temporary that later instructions reference.',
    source: `int main() {
    int a = 2;
    int b = 3;
    int c = 4;
    int d = 5;
    int r = (a + b) * (c - d) + (a * c) - (b * d) + (a + c) * (b + d) - (a - b) * (c + d) + (a * d) * (b * c);
    return r;
}
`,
    phases: [
      { steps: [{ op: 'analyze', repeat: 5 }] },
      { steps: [{ op: 'reorder', repeat: 1 }, { op: 'analyze', repeat: 3 }] },
      { steps: [{ op: 'analyze', repeat: 5 }, { op: 'dependency', repeat: 1 }] },
    ],
  },
  {
    id: 'complex-dependencies', title: 'Complex instruction dependencies', category: 'Complex dependencies',
    description: 'Variables are repeatedly read and rewritten: RAW, WAR and WAW dependencies limit reordering.',
    source: `int main() {
    int x = 1;
    x = x + 2;
    int y = x * x;
    x = y - x;
    int z = x + y;
    y = z * 2;
    x = x + y;
    z = z - x;
    y = y + z * x;
    return x + y + z;
}
`,
    phases: [
      { steps: [{ op: 'dependency', repeat: 4 }, { op: 'analyze', repeat: 2 }] },
      { steps: [{ op: 'reorder', repeat: 2 }, { op: 'dependency', repeat: 2 }] },
      { steps: [{ op: 'dependency', repeat: 3 }] },
    ],
  },
  {
    id: 'independent-instructions', title: 'Independent instructions (reorderable)', category: 'Independent instructions',
    description: 'Many mutually independent computations that can legally be reordered.',
    source: `int main() {
    int a = 1;
    int b = 2;
    int c = 3;
    int d = 4;
    int e = 5;
    int f = 6;
    int p = a + b;
    int q = c * d;
    int r = e - f;
    int s = a * f;
    int t = b + e;
    int u = c - d;
    int v = a * e;
    int w = b * d;
    return p + q + r + s + t + u + v + w;
}
`,
    phases: [
      { steps: [{ op: 'reorder', repeat: 4 }] },
      { steps: [{ op: 'analyze', repeat: 2 }] },
      { steps: [{ op: 'reorder', repeat: 3 }, { op: 'dependency', repeat: 1 }] },
    ],
  },
  {
    id: 'multiple-blocks', title: 'Multiple basic blocks', category: 'Multiple basic blocks',
    description: 'A loop containing a branch: several basic blocks and loop-carried dependencies.',
    source: `int main() {
    int n = 10;
    int s = 0;
    int i = 0;
    int k = 3;
    while (i < n) {
        int t = i * k + n;
        if (t > 20) {
            s = s + t - k;
        } else {
            s = s + i * 2;
        }
        i = i + 1;
    }
    return s;
}
`,
    phases: [
      { steps: [{ op: 'analyze', repeat: 2 }, { op: 'dependency', repeat: 2 }] },
      { steps: [{ op: 'optimize', repeat: 1 }, { op: 'reorder', repeat: 2 }] },
      { steps: [{ op: 'analyze', repeat: 3 }] },
    ],
  },
  {
    id: 'repeated-optimization', title: 'Repeated optimization operations', category: 'Repeated optimization',
    description: 'Constants to fold/propagate, a helper function, and alternating optimization and reordering passes.',
    source: `int helper(int x) {
    int k = 4 * 5;
    int m = k + 2;
    return x * m + (3 + 4);
}

int main() {
    int a = 2 + 3;
    int b = a * 4;
    int c = b - a;
    int d = helper(c) + 6 * 7;
    int e = d / 2 + (8 - 3);
    return e;
}
`,
    phases: [
      { steps: [{ op: 'optimize', repeat: 1 }, { op: 'analyze', repeat: 2 }] },
      { steps: [{ op: 'reorder', repeat: 2 }, { op: 'analyze', repeat: 1 }] },
      { steps: [{ op: 'optimize', repeat: 1 }, { op: 'reorder', repeat: 2 }, { op: 'dependency', repeat: 1 }] },
      { steps: [{ op: 'analyze', repeat: 4 }] },
      { steps: [{ op: 'optimize', repeat: 1 }, { op: 'reorder', repeat: 1 }] },
    ],
  },
]);

/** Phase script used when a program has no dedicated script (the user's own Module 1 program, scalability runs). */
export const GENERIC_PHASES = Object.freeze([
  { steps: [{ op: 'analyze', repeat: 3 }, { op: 'dependency', repeat: 1 }] },
  { steps: [{ op: 'reorder', repeat: 2 }, { op: 'analyze', repeat: 1 }] },
  { steps: [{ op: 'optimize', repeat: 1 }, { op: 'reorder', repeat: 1 }, { op: 'dependency', repeat: 1 }] },
]);

/** Deterministic scalable program: n independent statements, a running sum, and a small loop. */
export function generateScalableProgram(n) {
  const lines = ['int main() {', '    int a = 3;', '    int b = 5;'];
  for (let k = 1; k <= n; k += 1) lines.push(`    int v${k} = (a + ${k}) * (b - ${(k % 4) + 1}) + a * b;`);
  lines.push('    int s = 0;');
  for (let k = 1; k <= n; k += 1) lines.push(`    s = s + v${k};`);
  lines.push('    int i = 0;', '    while (i < 3) {', '        s = s + i;', '        i = i + 1;', '    }', '    return s;', '}');
  return `${lines.join('\n')}\n`;
}
