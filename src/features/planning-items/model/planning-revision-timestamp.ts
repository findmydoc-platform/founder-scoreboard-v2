function subMillisecondFraction(timestamp: string): string {
  const match = /:\d{2}\.\d{3}(\d+)/.exec(timestamp);
  return (match?.[1] || "").replace(/0+$/, "");
}

export function samePlanningRevision(left: string, right: string): boolean {
  return Date.parse(left) === Date.parse(right) && subMillisecondFraction(left) === subMillisecondFraction(right);
}
