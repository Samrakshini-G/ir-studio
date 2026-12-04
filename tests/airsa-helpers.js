import { analyzeSource } from '../src/js/services/airsa/experiments.js';

export const withAliases = (r) => r;
export function analyze(source) {
  const r = analyzeSource(source);
  if (!r.tac?.success) throw new Error(`test program failed to analyze: ${JSON.stringify(r.diagnostics?.slice(0, 2))}`);
  return r;
}
export const PROGRAMS = {
  arithmetic: 'int main(){ int a=7; int b=3; int c=a*b+a-b; return c; }',
  temps: 'int main(){ int a=2; int b=3; int c=4; int d=5; int r=(a+b)*(c-d)+(a*c)-(b*d)+(a+c)*(b+d); return r; }',
  blocks: 'int main(){ int n=10; int s=0; int i=0; while(i<n){ int t=i*3+n; if(t>20){ s=s+t-3; } else { s=s+i*2; } i=i+1; } return s; }',
  calls: 'int g(int x,int y){ return x*y+1; } int main(){ int r=g(2,3)+g(4,5); return r; }',
  constants: 'int main(){ int a=2+3; int b=a*4; int c=b-a; int d=(8-3)*c; return d; }',
  divide: 'int main(){ int a=10; int b=0; int c=a/b; return c; }',
};
