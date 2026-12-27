import { expect, test } from "vitest";
import { verifyCatalogSecurity } from "../../../scripts/lib/database-security/catalog-security.mjs";

async function inspect(rows) {
  const failures = [];
  await verifyCatalogSecurity({
    query: async sql => ({ rows: sql.includes("relation.relkind in ('r', 'p', 'v', 'm', 'f')") ? rows : [] }),
  }, failures);
  return failures.filter(message => message.startsWith("forbidden authenticated table privileges"));
}

for (const table of ["tasks", "task_links", "founder_sprint_scores"]) {
  test.each(["INSERT", "UPDATE", "DELETE"])("the catalog verifier rejects authenticated %s on " + table, async privilege => {
    expect(await inspect([{ role_name: "authenticated", relation_name: table, privilege_name: privilege }]))
      .toEqual(["forbidden authenticated table privileges: " + table + ":" + privilege]);
  });
  test("the write check excludes team reads and service-owned writes on " + table, async () => {
    expect(await inspect([
      { role_name: "authenticated", relation_name: table, privilege_name: "SELECT" },
      { role_name: "service_role", relation_name: table, privilege_name: "INSERT" },
    ])).toEqual([]);
  });
}
