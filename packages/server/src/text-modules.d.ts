// Bun imports `*.txt` with `{ type: "text" }` as a string (used for the
// models.dev catalog snapshot, see src/lib/catalog.ts).
declare module "*.txt" {
    const text: string;
    export default text;
}
