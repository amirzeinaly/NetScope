# Performance

Measured on 2026-12-22 on the development computer, Windows 11, Node 26.15. Local generated data, one run each, milliseconds.

| Requests | Import | Saved to disk | Search bodies | Global search | Open session | Database |
|---|---|---|---|---|---|---|
| 1,000 | 39 | 18 | 3 | 11 | 7 | 2 MB |
| 10,000 | 133 | 811 | 14 | 98 | 98 | 37 MB |
| 100,000 | 1,311 | 10,719 | 149 | 1,313 | 1,554 | 288 MB |

Page with 99,248 requests, main-thread tasks over 50 ms: none for filtering, clearing the filter, selecting and returning to Traffic. Opening Insights: 145, 65 and 61. Opening the API Explorer: 341.

From version 1.2, not measured again: bodies of 1, 10 and 50 MB open in 0.1, 0.3 and 1.6 s.

Not measured: 50,000 requests on their own, several devices at once, many WebSocket connections, long recordings, CPU use, memory use of 1.3.
