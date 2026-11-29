"""Build data/superstore.js from Tableau's "Sample - Superstore.xlsx" (Orders sheet).

Usage:  python tools/build_data.py "path/to/Sample - Superstore.xlsx"
Output: data/superstore.js  (window.SUPERSTORE = {...}), loaded by index.html.

Rows are kept at order-line level so the page can count distinct orders and drill into products.
Strings are dictionary-encoded to keep the file small.
"""
import json
import sys
from pathlib import Path

import pandas as pd

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / "data" / "superstore.js"

o = pd.read_excel(src, sheet_name="Orders")
o["Order Date"] = pd.to_datetime(o["Order Date"])

def dictionary(col):
    vals = sorted(o[col].astype(str).unique())
    return vals, {v: i for i, v in enumerate(vals)}

regions, ri = dictionary("Region")
segments, si = dictionary("Segment")
subs, ui = dictionary("Sub-Category")
prods, pi = dictionary("Product Name")
orders, oi = dictionary("Order ID")
sub_cat = o.groupby("Sub-Category")["Category"].first().to_dict()

rows = []
for oid, d, reg, seg, sub, prod, sales, profit in zip(
        o["Order ID"], o["Order Date"], o["Region"], o["Segment"],
        o["Sub-Category"], o["Product Name"], o["Sales"], o["Profit"]):
    rows.append([
        d.year, d.month, d.day, oi[str(oid)],
        ri[str(reg)], si[str(seg)], ui[str(sub)], pi[str(prod)],
        round(float(sales), 2), round(float(profit), 2),
    ])

payload = {
    "source": "Tableau sample data: Sample - Superstore (Orders)",
    "columns": ["Yr", "Mo", "Dy", "Oid", "Region", "Segment", "Sub", "Prod", "Sales", "Profit"],
    "dict": {"Region": regions, "Segment": segments, "Sub": subs, "Prod": prods},
    "subCategory": sub_cat,
    "rows": rows,
}
out.write_text("window.SUPERSTORE = " + json.dumps(payload, separators=(",", ":")) + ";\n", encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size/1024:.0f} KB, {len(rows)} rows)")
