import { beforeEach, expect, test, vi } from "vitest";
import { openLocalWorkspace } from "../../../scripts/lib/local-maintenance.mjs";

const { status, connect, query, end } = vi.hoisted(() => ({
  status: vi.fn(),
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));
vi.mock("../../../scripts/lib/local-supabase-target.mjs", () => ({ localSupabaseStatus: status }));
vi.mock("pg", () => ({ default: { Client: class { connect = connect; query = query; end = end; } } }));

beforeEach(() => {
  vi.resetAllMocks();
  status.mockResolvedValue({ DB_URL: "validated-target" });
  query.mockResolvedValue({ rowCount: 1, rows: [{ active: false }] });
});

test("a changed disposable target after seed prevents an operator connection", async () => {
  await expect(openLocalWorkspace("different-target")).rejects.toThrow("local");
  expect(connect).not.toHaveBeenCalled();
});

test.each([0, 2])("rejects an ambiguous singleton count of %i", async rowCount => {
  query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rowCount });
  await expect(openLocalWorkspace("validated-target")).rejects.toThrow("maintenance");
  expect(end).toHaveBeenCalled();
});

test("local reset requires an explicitly open operator result", async () => {
  query.mockResolvedValue({ rowCount: 1, rows: [{ active: true }] });
  await expect(openLocalWorkspace("validated-target")).rejects.toThrow("maintenance");
});

test("the verified reset target can start accepting synthetic app writes", async () => {
  await openLocalWorkspace("validated-target");
  expect(connect).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledOnce();
});
