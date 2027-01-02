package pk.crsp.app.data

import org.json.JSONArray
import org.json.JSONObject

data class Shop(val open: Boolean, val message: String, val hours: String, val phone: String, val address: String)
data class Category(val id: String, val name: String)
data class Option(val id: String, val name: String, val priceDelta: Long, val isDefault: Boolean)
data class Group(val id: String, val name: String, val min: Int, val max: Int, val options: List<Option>)
data class Item(
    val id: String, val categoryId: String, val name: String, val description: String, val price: Long,
    val available: Boolean, val image: String, val popular: Boolean, val groups: List<Group>,
)
/** One of this dish with its usual choices (the sheet's defaults, then the first options of any required group). Used by "+" and by dropping a dish on the bucket. */
fun Item.quickLine(): Line {
    val ids = linkedSetOf<String>()
    groups.forEach { g ->
        val picked = g.options.filter { it.isDefault }.take(g.max).map { it.id }.toMutableList()
        for (o in g.options) { if (picked.size >= g.min) break; if (o.id !in picked) picked += o.id }
        ids += picked
    }
    return Line(id, ids.toList(), 1)
}
data class Offer(val title: String, val text: String, val sample: Boolean)
data class Menu(val shop: Shop, val categories: List<Category>, val items: List<Item>, val offers: List<Offer>)
data class User(val name: String, val email: String, val phone: String, val birthday: String)
data class Order(val id: String, val orderNo: String, val total: Long, val type: String, val state: String, val status: String, val createdAt: String, val items: String)
data class Line(val itemId: String, val optionIds: List<String>, val quantity: Int)

/** Money arrives in paisa. */
fun rs(paisa: Long): String = if (paisa % 100 == 0L) "Rs %,d".format(paisa / 100) else "Rs %,.2f".format(paisa / 100.0)

fun Item.unitPrice(optionIds: List<String>): Long =
    price + groups.flatMap { it.options }.filter { it.id in optionIds }.sumOf { it.priceDelta }

fun <T> JSONArray.map(f: (JSONObject) -> T): List<T> = (0 until length()).map { f(getJSONObject(it)) }

fun parseMenu(j: JSONObject): Menu {
    val s = j.getJSONObject("shop")
    return Menu(
        Shop(s.getBoolean("open"), s.getString("message"), s.getString("hours"), s.getString("phone"), s.optString("address")),
        j.getJSONArray("categories").map { Category(it.getString("id"), it.getString("name")) },
        j.getJSONArray("items").map { i ->
            Item(
                i.getString("id"), i.getString("categoryId"), i.getString("name"), i.optString("description"), i.getLong("price"),
                i.getBoolean("available"), i.optString("image"), i.optBoolean("popular"),
                i.getJSONArray("groups").map { g ->
                    Group(g.getString("id"), g.getString("name"), g.getInt("min"), g.getInt("max"), g.getJSONArray("options").map { o ->
                        Option(o.getString("id"), o.getString("name"), o.getLong("priceDelta"), o.getBoolean("isDefault"))
                    })
                },
            )
        },
        j.getJSONArray("offers").map { Offer(it.getString("title"), it.getString("text"), it.getBoolean("sample")) },
    )
}

fun parseUser(j: JSONObject) = User(j.getString("name"), j.getString("email"), j.getString("phone"), j.getString("birthday"))
fun parseOrder(j: JSONObject) = Order(
    j.getString("id"), j.getString("orderNo"), j.getLong("total"), j.getString("type"),
    j.getString("state"), j.getString("status"), j.getString("createdAt"), j.getString("items"),
)
