const clean = (value: string) =>
  value
    .replace(/["\\]/g, "'")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .slice(0, 300);

/** One line per event, in the format of the server's logs. */
export function log(
  event: string,
  phase: "start" | "end" | "fail",
  fields: Record<string, string | number>,
  message: string,
): void {
  const text = Object.entries(fields)
    .map(([key, value]) => `${key}=${typeof value === "number" ? value : `"${clean(value)}"`}`)
    .join(" ");
  console[phase === "fail" ? "error" : "log"](
    `${new Date().toISOString()} [${event}] [${phase}] ${text}${text ? " " : ""}- ${message}`,
  );
}
