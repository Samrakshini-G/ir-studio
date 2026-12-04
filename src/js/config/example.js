/** Sample C-like program loaded into the editor. */
export const EXAMPLE_PROGRAM = `// IR Studio sample program
int factorial(int n) {
    int result = 1;
    int i = 1;
    while (i <= n) {
        result = result * i;
        i = i + 1;
    }
    return result;
}

int main() {
    int a = 5;
    int b = 3;
    int c = a * b + (a - b) / 2;
    if (c > 10) {
        c = c - 10;
    } else {
        c = c + 10;
    }
    int f = factorial(a);
    return c + f;
}
`;
