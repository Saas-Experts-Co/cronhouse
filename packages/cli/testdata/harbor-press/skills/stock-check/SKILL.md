---
name: stock-check
description: List SKU ids whose on-hand is strictly below reorder. Do not include threshold rows. Do not invent SKUs.
---

# Stock check

Read the staged `stock.csv`. List SKU ids whose on-hand is strictly below reorder. Do not include rows at the threshold. Do not invent SKUs.
