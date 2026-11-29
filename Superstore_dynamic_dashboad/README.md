# Superstore Dynamic Dashboard

An interactive, animated sales dashboard built on Tableau's **Sample - Superstore** data.
It is a static web page (HTML + JavaScript, no server, no external libraries), published with
GitHub Pages and embedded in Tableau Public through a **Web Page** object.

Live page: https://hiroakimo.github.io/Tableau_Public/superstore_dynamic_dashboard/

## What it does

- **YTD in Pacific Time** — when the current year is selected, every year is cut at the end of the
  previous day in PT, so the current year and prior years cover the same period. The cutoff rolls
  over at 00:00 PT.
- **Play through years** (▶) with animated transitions, plus year, measure (Sales / Profit),
  Segment, Category, Sub-Category and Month filters.
- **Monthly → daily drill-down**: click a month (or a Month chip) to see daily values vs. the same
  month last year.
- **Sub-category → product drill-down**: click a sub-category (or pick it from the list) to see the
  top 10 and bottom 10 products by profit.
- Region ranking (click to filter) and a diverging profit / loss chart.

## Files

```
superstore_dynamic_dashboard/
├── index.html            # page entry point
├── src/
│   ├── app.js            # dashboard logic and SVG charts
│   └── styles.css        # dark theme, layout, animations
├── data/
│   └── superstore.js     # data snapshot (window.SUPERSTORE), generated
└── tools/
    └── build_data.py     # regenerates data/superstore.js from the Excel file
```

## Update the data

```bash
pip install pandas openpyxl
python tools/build_data.py "path/to/Sample - Superstore.xlsx"
```

The script reads the `Orders` sheet and writes `data/superstore.js` (order-line level,
dictionary-encoded, about 470 KB).

## Embed in Tableau Public

1. Push this folder to the `Tableau_Public` repository and make sure GitHub Pages is enabled
   (Settings → Pages → Deploy from branch `main`, folder `/ (root)`).
2. In Tableau Desktop / Tableau Public, create a dashboard with a fixed size of about
   **800 × 1850 px** (the page is a single 760 px column, about 1,800 px tall).
3. Add a **Web Page** object and set its URL to
   `https://hiroakimo.github.io/Tableau_Public/superstore_dynamic_dashboard/`.
4. Publish to Tableau Public.

## Notes

- The data is a static snapshot of Tableau's sample data. The live, Tableau Cloud version of this
  dashboard is a Tableau data app (viz extension) that queries the published data source instead.
- Dates in the source have no time of day; "today" is evaluated in Pacific Time in the viewer's
  browser.
