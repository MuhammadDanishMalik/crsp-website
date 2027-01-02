# Look and feel
- Colours (same as the website): red `#E30E1F`, page `#F7F7F8`, white cards, ink `#16161A`, gold `#F5B301`, muted `#6B6B76`. Defined once in `ui/Theme.kt`.
- Light theme only for now. No dynamic (wallpaper) colour: the brand stays red.
- Spacing steps 4 / 8 / 12 / 16 / 24 dp. Screen edge 16 dp.
- Corners: moderate. Cards 16 dp, rows and wide buttons 12–14 dp, sheets 22 dp.
- One main action per screen: a full-width red button, 52 dp high.
- Prices are written `Rs 650` (`rs()` in `data/Models.kt`), never with decimals unless there are paisa.
- Touch targets at least 48 dp. Every icon-only button has a content description.
- Every screen has loading, empty and error states with a "Try again" button.
- Words are short and plain.

## Home screen pattern
- Header: shop + basket, "Hungry? Order & eat.", pill search.
- Categories are a **dial** (`ui/CategoryDial.kt`): swipe the wheel, the top one is chosen. Do not replace it with plain chips.
- Dishes: two columns, round photo half above a white card, black "Popular" pill, price, round add button.
- Above the nav: search button, the **Bucket**, categories button. Dine-in / Takeaway / Delivery is chosen in the basket (`ServiceCards`), not on Home.
- Navigation: black bar docked to the bottom (raised sides, icon over a small label, round avatar for Account), current tab white.
- Basket: not a sheet. Touch the bucket: it swells, opens out into a dark card of dishes (−/+ and price pill per row) while the page behind blurs; a white card holds the total and a **slide to checkout** button (`SlideButton`). Closing runs it backwards into the bucket. Checkout is steps inside that card (Basket → How and where → Check and send → Waiting → Confirmed), a step bar on top, **Next** buttons, slide only on the last step. After sending, the card waits and polls the order every 3 s (max 10 min); the soft pulse while waiting is the one allowed endless animation and stops when the shop answers.
- Never show a discount badge or price the platform did not send.

## Feel (motion and vibration), all in `ui/Fx.kt`
- **Interactive, not canned:** motion follows the finger. Touch a dish card and it grows ~6%; hold and move to carry it (ghost under the finger, original dims). The basket **Bucket** (dark pill: bag, count, price) grows a little while any card is touched; once a dish is carried it is small and sunk low while the dish is far, then swells, rises and leans toward the finger as the dish comes closer (`DragCart.closeness` over the whole screen, `near` for the last stretch) (`DragCart.near`, read in draw/graphicsLayer only). Let go on the bucket to add, or tap "+" and the dish flies in: both add the usual choices (`Item.quickLine()`) and open nothing; the bucket opens the basket only when the customer touches it. Tapping the card itself opens the sheet to customise. Dropped anywhere else, the dish flies back. Never replace this with a fixed, time-based animation. All in `ui/DragToBasket.kt`.
- **Micro, not big:** the user should feel it, not wait for it. No full spins, no wobble, scale changes within about 12%.
- One spring everywhere: `jelly()`. Pressables use `bouncy`, changing counts use `popOn`, new cards `bubbleIn`.
- The category wheel is a real circle that loops, tilts its items, shows notches and a down arrow, and nudges once as a hint.
- Vibration: `tick` for each wheel notch / stepper / option, `tap` for buttons, `success` for added or ordered. Never vibrate without a touch.
- Animate in `graphicsLayer` only; no endless animations.
- Birthday is picked on the arc wheel (`ui/BirthdayStep.kt`): day, month, year. Do not replace it with a calendar dialog.
- Dish and basket open in `ui/IosSheet.kt` (spring up, page behind steps back, drag down to close, light vibration). Use it for any new sheet.
- Home order: category wheel (top half of a circle) → 6 dishes → **More** (all categories) → deals wheel (bottom half, `flipped`). Keep the two wheels mirrored.
- Under each wheel one solid red **down arrow**. Below the deals wheel: a big card with the whole deal picture, name, contents and button.

## Basket motion plan (phases, all in `ui/MainScreen.kt` `BasketPanel` and `ui/CartScreen.kt`)
1. **Touch:** the bucket grows a little under the finger (`Bucket`).
2. **Lift (0–15%):** bucket swells ~8% and the page behind dims; blur turns on once at a fixed radius (never re-blurred per frame).
3. **Open (spring, 0–100%):** the bucket's own rectangle grows into the card, corners relax from pill to 28 dp; the bucket's face fades out first.
4. **Reveal (35–75%):** content fades in and rises; then back arrow, step-bar segments and dishes enter one after another (`enter()`, 55 ms apart, first 8 only).
5. **Steps:** new step glides in over a longer path than the old one leaves (depth); the bar segment fills left to right; title slides vertically; the arrow leans back when there is a step to return to; Next's arrow slides forward when pressed; totals roll per digit.
6. **Send:** slide thumb grows under the finger, ticks at half way, springs back if let go early.
7. **Answer:** a ring ripples out once, the tick/cross pops, vibration on accepted.
8. **Close:** pull the header down: the card follows the finger, shrinks slightly, the page comes back; past ~12% of the screen (or a fast flick) it closes into the bucket, otherwise it springs back.
Micro motions stay under ~12% scale / 10 dp travel; everything runs in graphicsLayer.

## Text fields
Every text field is `LabelInput` (ui/LabelInput.kt), a 1:1 port of the bench "Label input" block. Do not use OutlinedTextField or TextField for forms. The label is the placeholder, lifts into the top edge on focus, the outline darkens (1 to 1.5) and the top line parts under the label. Corner 20 dp, height 52 dp.

## Icons
All icons are Iconsax (`ui/Iconsax.kt`, generated from iconsax-react 0.0.8, MIT). Use `Icon(Isx.Home.linear, ...)`; the filled `.bold` variant marks the active/selected state (bottom nav). Do not use `Icons.Filled.*` from material-icons. To add one, add its name to the map in the generator and regenerate, never hand-draw.
