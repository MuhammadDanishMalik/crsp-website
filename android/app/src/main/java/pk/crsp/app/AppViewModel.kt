package pk.crsp.app

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import pk.crsp.app.data.*

enum class Screen { Welcome, SignIn, SignUp, Verify, Main, Cart }
enum class Tab { Home, Orders, Account }

/** How the customer gets the food. Dine-in is sent as a pickup with a kitchen tag (the server only knows pickup / delivery). */
enum class Service(val label: String, val icon: String, val line: String) {
    DineIn("Dine-in", "🍽️", "Eat at the shop"),
    Takeaway("Takeaway", "🥡", "Skip the wait"),
    Delivery("Delivery", "🛵", "To your door"),
}

class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("crsp", Context.MODE_PRIVATE)
    private var token: String? = prefs.getString("token", null)

    var signedIn by mutableStateOf(token != null); private set
    var screen by mutableStateOf(if (token != null) Screen.Main else Screen.Welcome)
    var tab by mutableStateOf(Tab.Home); private set

    var menu by mutableStateOf<Menu?>(null); private set
    var menuError by mutableStateOf<String?>(null); private set
    var user by mutableStateOf<User?>(null); private set
    var points by mutableStateOf<Int?>(null); private set
    var orders by mutableStateOf<List<Order>?>(null); private set
    var ordersError by mutableStateOf<String?>(null); private set

    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null)
    var pendingEmail by mutableStateOf(""); private set
    private var pendingPassword = "" // in memory only: sent once more with the code, so only the person who signed up can confirm
    var devCode by mutableStateOf<String?>(null); private set
    var placed by mutableStateOf<String?>(null)
    var service by mutableStateOf(runCatching { Service.valueOf(prefs.getString("service", "Takeaway")!!) }.getOrDefault(Service.Takeaway)); private set
    fun chooseService(s: Service) { service = s; prefs.edit().putString("service", s.name).apply() }
    /** The order's real type from the shop system: the till, kitchen and reports use the same word. */
    fun serviceLabel(o: Order): String = when (o.type) {
        "dine_in" -> Service.DineIn.label
        "delivery" -> Service.Delivery.label
        else -> Service.Takeaway.label
    }

    // the order just sent: the basket card stays open on a "waiting for the shop" step until the shop answers
    var trackNo by mutableStateOf<String?>(null); private set
    var trackTotal by mutableStateOf(0L); private set
    var trackOrder by mutableStateOf<Order?>(null); private set
    private var watching: kotlinx.coroutines.Job? = null

    private fun watchOrder() {
        watching?.cancel()
        watching = viewModelScope.launch {
            var tries = 0
            while (trackNo != null && tries < 200) { // every 3 s, for at most ten minutes
                delay(3000); tries++
                try {
                    val list = Api.call("orders", token = token).getJSONArray("orders").map(::parseOrder)
                    orders = list
                    val o = list.find { it.orderNo == trackNo }
                    if (o != null) { trackOrder = o; if (o.state != "new") break }
                } catch (e: ApiException) { if (e.status == 401) break } catch (_: Exception) {}
            }
        }
    }

    fun finishTracking(toOrders: Boolean) {
        watching?.cancel()
        trackNo = null; trackOrder = null
        go(Screen.Main)
        if (toOrders) open(Tab.Orders)
    }

    var cart by mutableStateOf(loadCart()); private set
    private var orderId = UUID.randomUUID().toString() // same id on a retry: the server never saves it twice

    init {
        loadMenu()
        if (signedIn) loadMe()
    }

    fun go(to: Screen) { error = null; screen = to }
    fun open(t: Tab) {
        tab = t
        if (t == Tab.Orders && signedIn) loadOrders()
        if (t == Tab.Account && signedIn) loadMe()
        if (t == Tab.Home) loadMenu()
    }

    fun loadMenu() = viewModelScope.launch {
        menuError = null
        try {
            val m = parseMenu(Api.call("menu"))
            menu = m
            // drop basket lines for dishes that left the menu
            saveCart(cart.filter { l -> m.items.any { it.id == l.itemId } })
        } catch (e: Exception) {
            if (menu == null) menuError = e.message ?: "Could not load the menu"
        }
    }

    private fun loadMe() = viewModelScope.launch {
        try {
            val j = Api.call("me", token = token)
            user = parseUser(j.getJSONObject("user"))
            points = if (j.isNull("points")) null else j.getInt("points")
        } catch (e: ApiException) {
            if (e.status == 401) signOut()
        }
    }

    fun loadOrders() = viewModelScope.launch {
        ordersError = null
        try {
            orders = Api.call("orders", token = token).getJSONArray("orders").map(::parseOrder)
        } catch (e: ApiException) {
            if (e.status == 401) signOut() else ordersError = e.message
        }
    }

    private fun action(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try { block() } catch (e: Exception) { error = e.message ?: "Something went wrong" } finally { busy = false }
        }
    }

    private fun awaitCode(email: String, password: String, reply: JSONObject) {
        pendingEmail = email
        pendingPassword = password
        devCode = reply.optString("devCode").ifEmpty { null }
        go(Screen.Verify)
    }

    private fun signedInWith(j: JSONObject) {
        token = j.getString("token")
        prefs.edit().putString("token", token).apply()
        user = parseUser(j.getJSONObject("user"))
        signedIn = true
        pendingPassword = ""
        devCode = null
        loadMe()
        go(if (cart.isEmpty()) Screen.Main else Screen.Cart)
    }

    fun register(name: String, email: String, phone: String, birthday: String, password: String) = action {
        val r = Api.call("auth/register", JSONObject().put("name", name).put("email", email).put("phone", phone).put("birthday", birthday).put("password", password))
        awaitCode(r.getString("email"), password, r)
    }

    fun verify(code: String) = action {
        signedInWith(Api.call("auth/verify", JSONObject().put("email", pendingEmail).put("code", code).put("password", pendingPassword)))
    }

    fun resend() = action {
        val r = Api.call("auth/resend", JSONObject().put("email", pendingEmail))
        devCode = r.optString("devCode").ifEmpty { devCode }
    }

    fun signIn(email: String, password: String) = action {
        try {
            signedInWith(Api.call("auth/login", JSONObject().put("email", email).put("password", password)))
        } catch (e: ApiException) {
            if (!e.body.optBoolean("needsVerification")) throw e
            awaitCode(e.body.getString("email"), password, e.body)
        }
    }

    fun signOut() {
        token = null
        prefs.edit().remove("token").apply()
        signedIn = false
        user = null; points = null; orders = null
        tab = Tab.Home
        go(Screen.Welcome)
    }

    fun add(line: Line) {
        val same = cart.indexOfFirst { it.itemId == line.itemId && it.optionIds.toSet() == line.optionIds.toSet() }
        changeCart(
            if (same < 0) cart + line
            else cart.mapIndexed { i, l -> if (i == same) l.copy(quantity = minOf(20, l.quantity + line.quantity)) else l },
        )
    }

    fun setQuantity(index: Int, quantity: Int) = changeCart(
        if (quantity <= 0) cart.filterIndexed { i, _ -> i != index }
        else cart.mapIndexed { i, l -> if (i == index) l.copy(quantity = minOf(20, quantity)) else l },
    )

    private fun changeCart(lines: List<Line>) {
        orderId = UUID.randomUUID().toString()
        saveCart(lines)
    }

    private fun saveCart(lines: List<Line>) {
        cart = lines
        val a = JSONArray()
        lines.forEach { a.put(JSONObject().put("itemId", it.itemId).put("options", JSONArray(it.optionIds)).put("quantity", it.quantity)) }
        prefs.edit().putString("cart", a.toString()).apply()
    }

    private fun loadCart(): List<Line> = runCatching {
        JSONArray(prefs.getString("cart", "[]")).map { j ->
            val o = j.getJSONArray("options")
            Line(j.getString("itemId"), (0 until o.length()).map(o::getString), j.getInt("quantity"))
        }
    }.getOrDefault(emptyList())

    fun placeOrder(service: Service, pickupIn: Int, table: String, address: String, location: Pair<Double, Double>?, note: String) = action {
        val pickup = service != Service.Delivery
        val lines = JSONArray()
        cart.forEach { lines.put(JSONObject().put("itemId", it.itemId).put("quantity", it.quantity).put("modifierIds", JSONArray(it.optionIds))) }
        val body = JSONObject().put("clientId", orderId).put("pickup", pickup).put("lines", lines)
        if (pickup) {
            body.put("pickupIn", pickupIn).put("serviceType", if (service == Service.DineIn) "dine_in" else "takeaway")
            if (service == Service.DineIn && table.isNotBlank()) body.put("tableNo", table.trim())
        } else {
            body.put("address", address)
            location?.let { body.put("lat", it.first).put("lng", it.second) }
        }
        // dine-in / takeaway / delivery travel as a real order type now; the note is only what the customer typed
        val full = note.trim().take(200)
        if (full.isNotEmpty()) body.put("note", full)
        val r = Api.call("orders", body, token)
        placed = "Order ${r.getString("orderNo")} sent · ${rs(r.getLong("total"))}"
        trackNo = r.getString("orderNo"); trackTotal = r.getLong("total"); trackOrder = null
        changeCart(emptyList())
        watchOrder()
    }
}
