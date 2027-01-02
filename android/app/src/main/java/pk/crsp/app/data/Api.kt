package pk.crsp.app.data

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import pk.crsp.app.BuildConfig

class ApiException(message: String, val status: Int, val body: JSONObject = JSONObject()) : Exception(message)

/** The only way the app reaches the platform. */
object Api {
    /** Menu photos are paths on the website. */
    fun absolute(path: String) = if (path.startsWith("/")) BuildConfig.API_URL + path else path

    suspend fun call(path: String, body: JSONObject? = null, token: String? = null): JSONObject = withContext(Dispatchers.IO) {
        try {
            val c = URL("${BuildConfig.API_URL}/api/app/$path").openConnection() as HttpURLConnection
            try {
                c.connectTimeout = 15_000
                c.readTimeout = 45_000
                if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
                if (body != null) {
                    c.requestMethod = "POST"
                    c.doOutput = true
                    c.setRequestProperty("Content-Type", "application/json")
                    c.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                val status = c.responseCode
                val text = (if (status < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
                val json = runCatching { JSONObject(text) }.getOrElse { throw ApiException("The server is not answering properly. Try again.", status) }
                if (status >= 400) throw ApiException(json.optString("error", "Something went wrong"), status, json)
                json
            } finally {
                c.disconnect()
            }
        } catch (e: IOException) {
            throw ApiException("No connection. Check your internet and try again.", 0)
        }
    }
}
