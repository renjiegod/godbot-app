package expo.modules.godbotnative

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException

private val inboxPayload = Regex("""transfer\.[0-9a-f]{64}/inbox/[0-9a-f-]{36}/payload""")
private val imageExtensions = mapOf(
  "image/png" to "png", "image/jpeg" to "jpg", "image/webp" to "webp",
  "image/gif" to "gif", "image/bmp" to "bmp", "image/x-ms-bmp" to "bmp",
  "image/x-icon" to "ico", "image/vnd.microsoft.icon" to "ico", "image/avif" to "avif",
)

/** Shares the verified original as an image URI without loading its bytes or pixels into the JS heap. */
@Synchronized
internal fun copyTransferImage(context: Context, fileUri: String, label: String) {
  val uri = Uri.parse(fileUri)
  require(uri.scheme == "file")
  val source = File(requireNotNull(uri.path)).canonicalFile
  require(inboxPayload.matches(source.relativeTo(context.filesDir.canonicalFile).invariantSeparatorsPath))
  val info = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeFile(source.path, info)
  val extension = imageExtensions[info.outMimeType] ?: throw IOException("Unsupported clipboard image")
  val directory = File(context.cacheDir, "transfer-clipboard").apply { mkdirs() }
  val previous = directory.listFiles().orEmpty()
  val copy = File.createTempFile("image-", ".$extension", directory)
  try {
    source.inputStream().use { input -> copy.outputStream().use { output -> input.copyTo(output) } }
    val image = FileProvider.getUriForFile(context, context.packageName + ".godbot.files", copy)
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newUri(context.contentResolver, label, image))
  } catch (error: Exception) {
    copy.delete()
    throw error
  }
  previous.forEach { it.delete() }
}
