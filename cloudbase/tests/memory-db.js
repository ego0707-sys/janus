"use strict";

// Narrow in-memory implementation of the CloudBase calls used by expandAgent.
// Mirrors the SDK's different document return shapes inside/outside transactions.
function database({ missing } = {}) {
  let records = new Map(), writes = Promise.resolve();
  function collection(name, transactional = false) {
    if (!records.has(name)) records.set(name, new Map());
    const rows = records.get(name);
    return {
      doc(id) {
        return {
          async get() {
            const row = structuredClone(rows.get(id));
            if (!row && missing) return missing({ transactional });
            return { data:transactional ? row || null : row ? [row] : [] };
          },
          async set(value) {
            rows.set(id, { _id:id, ...structuredClone(value) });
          },
          async update(value) {
            if (!rows.has(id)) throw new Error("Missing record");
            Object.assign(rows.get(id), structuredClone(value));
          },
          async remove() { return { deleted:Number(rows.delete(id)) }; }
        };
      },
      where(filter) {
        const getRows = () => [...rows.values()].filter(row => Object.entries(filter).every(([k, v]) =>
          typeof v === "function" ? v(row[k]) : row[k] === v));
        let sort = () => 0, offset=0, max = 100, fields;
        return {
          orderBy(field, dir) {
            const prior=sort;
            sort = (a, b) => prior(a,b) || (a[field]<b[field]?-1:a[field]>b[field]?1:0) * (dir === "desc" ? -1 : 1);
            return this;
          },
          skip(n) { offset=n; return this; },
          limit(n) { max = n; return this; },
          field(projection) { fields = projection; return this; },
          async get() {
            const page = getRows().sort(sort).slice(offset,offset+max);
            return { data:structuredClone(fields ? page.map(r =>
              Object.fromEntries(Object.entries(r).filter(([k])=>fields[k] || (k==="_id" && fields[k]!==false)))) : page) };
          },
          async update(value) { getRows().forEach(row => Object.assign(row, structuredClone(value))); }
        };
      }
    };
  }
  return {
    command:{ lt:n => x => x < n, in:values => x => values.includes(x), neq:v => x => x !== v },
    collection,
    runTransaction(fn) {
      const work = writes.then(async () => {
        const snapshot = structuredClone(records);
        try { return await fn({ collection:name => collection(name, true) }); }
        catch (err) { records = snapshot; throw err; }
      });
      writes = work.catch(() => {});
      return work;
    }
  };
}
module.exports = { database };
