# Font floor 11px — report (Amr, 2026-12-06)

Amr: «سعر الوحدة بخط ٦.٣ بكسل مش مقبول مفيش حد هيقراه سيبه يتقسم على سطرين، أو شيل عمود سعر الوحدة من المقارنة الرباعية على ٣٦٠. ومتصغرش أي خط تحت ١١ بكسل في أي مكان»

Outcome: the clean two-part split fits everywhere at 11px, so the unit-price row stays in all compares (hiding was not needed).

## Every sub-11px size found and raised

Stylesheet `vercel-site/css/style.css` (inline styles in `app-v2-source.js`: only one, 14px — already fine; other JS/HTML: none):

| Where | Was | Now |
|---|---|---|
| Bottom-nav labels (base ≤899 tier) | 10.5px | 11px |
| Bottom-nav labels (narrow tier) | 10px | 11px |
| Bottom-nav labels @≤380px | 9.5px | 11px |
| `.v8-box-s` (package-card sub-value) | 10.5px | 11px |
| `.rolebadge` @≤380px | 10.5px | 11px |
| FAB greeting bubble @≤899px | 10.5px | 11px (text 152px @11px fits the 200px bubble on one line) |
| Compare excl-row header @≤380px | 10px | 11px |
| Compare n4 price @≤380px (round-3 block) | 10px | 11px |
| Compare tiers ≤899px: n4 price-long 10, ml-long 10, valwrap 10.5, MB unit 9/7, row headers 10.5/9.5, trust label 10.5/9.5 | 7–10.5px | all 11px+ (price-long 11.5, valwrap 11, headers 11, trust 11) |
| Compare tiers ≤560px: n4 price 10.5/9.5, ml-long 10.5/9.5, valwrap 10.5/10, MB unit 10/8.5/7, muted.small 9/8.5 | 7–10.5px | all 11px+ (price 11.5, valwrap 11–11.5, muted 11) |
| Compare tiers ≤380px: n3 price-long 10, n4 price 10/9, ml-long 10/9, valwrap 10/9.5, MB unit 10/8/6.3, muted.small 8/7.5, row headers 10/9.5/8, trust label 10.5 | 6.3–10.5px | all 11px (price 11–11.5) |

`clamp()` audit: only `.bigcode` clamp(20px,7vw,30px) — minimum 20px, fine. No rem/em font-sizes.

## Compare unit-price: clean split, no hiding

- `cmpVal()` now renders every compare value (quota/speed/unit) as whole parts: «102.14 ج» + «/1000 ميجا», «1.80 ج» + «/جيجا», «50,000» + «ميجا».
- CSS: parts sit in a flex container — one line in 2-way compares and wherever they fit; in 3/4-way cells they wrap cleanly between parts (never mid-number, each part stays on one line).
- Price+«ج» stays one line at ≥11px everywhere: compare card padding 3px + −6px inline margin, cell padding 2px sides, label columns n2 27% / n3 22–23% / n4 20%, letter-spacing −.25px on money lines @≤380px, and the `<wbr>` before «ج» removed (it let the annual cell break «27,365.00 / ج»).

## Headless-Chrome verification (real app, Alexandria, 390+360, light+dark)

Measured @11px: «93,324.00 ج» 60.3px · GB unit 57.1px · MB parts 44.6/52.2px · header «السعر شامل» 57.2px. Tables: 362px@390, 332px@360; n4 data inners 68/62px.

- Minimum computed font-size: **11px** on home, system page, search, compare n2/n3/n4, dark mode — zero offenders.
- Every price cell (incl. 47,880.00 / 27,365.00 annual / 38,988.00 12-month): **1 line** at 11–15px.
- Unit price: GB one line everywhere; MB («34.29 ج/1000 ميجا», «19.29 ج/1000 ميجا») clean 2-part split in n3/n4, each part 1 line @11px.
- Row headers ≤2 lines @11px («السعر شامل الضريبة» 2 lines in n4@360).
- No horizontal scroll, no cell overflow, trust pills contained @11px.
- FAB visible intersection **0** at 6 scroll stops on home + compare n4, both widths (strip unchanged, no gutter); elementFromPoint = FAB.
- Header 57px, logo 2 lines, nav 4 labels unclipped @11px; hero chips unclipped; FBB tile «من 171.00 ج/شهر» 1 line; «حتى 200» chip 1 line; search prices 1 line; search capacity/unit spec values 1 line @13.5px; greeting bubble 1 line @11px (200px wide).

## Tests

- redesign-dom: 288/0 (new font11 checks: CSS parse finds no font-size <11px incl. clamp/rem/em; inline-style scan; flex-part structure; geometry fits at measured em widths; nav/rolebadge/bubble/trust raises).
- fab-overlap-probe: compare gate now also requires minFont ≥11, valueLines ≤2, partLines ≤1.
- npm test: see COMMIT.txt.
