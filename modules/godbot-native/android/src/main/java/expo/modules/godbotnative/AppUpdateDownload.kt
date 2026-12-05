package expo.modules.godbotnative

import android.app.Activity
import android.app.DownloadManager
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import androidx.core.content.FileProvider
import androidx.core.os.bundleOf
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

/** The system owns the transfer and the app saves its download ID across app restarts. */
internal class AppUpdateDownload(private val context: Context) {
  companion object {
    private const val TITLE = "Godbot APK update"
    private const val APK_MIME = "application/vnd.android.package-archive"
  }

  private val manager = requireNotNull(context.getSystemService(DownloadManager::class.java))
  private val installerCache = File(context.cacheDir, "updates")
  private val preferences = context.getSharedPreferences("app-update-download", Context.MODE_PRIVATE)

  init {
    // DownloadManager state can outlive clearing app data, or an interruption during enqueue.
    val savedId = preferences.getLong("id", -1)
    val abandoned = manager.query(DownloadManager.Query())?.use { rows ->
      val idColumn = rows.getColumnIndexOrThrow(DownloadManager.COLUMN_ID)
      val titleColumn = rows.getColumnIndexOrThrow(DownloadManager.COLUMN_TITLE)
      buildList {
        while (rows.moveToNext()) {
          val id = rows.getLong(idColumn)
          if (id != savedId && rows.getString(titleColumn) == TITLE) add(id)
        }
      }
    }.orEmpty()
    abandoned.forEach(::remove)
  }

  fun status(): Bundle? {
    val manifestJson = preferences.getString("manifest", null) ?: return null
    val id = preferences.getLong("id", -1)
    return manager.query(DownloadManager.Query().setFilterById(id))?.use { rows ->
      if (!rows.moveToFirst()) return@use null
      val state = rows.getInt(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
      val reason = rows.getInt(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
      bundleOf(
        "id" to id,
        "manifestJson" to manifestJson,
        "bytesWritten" to rows.getLong(rows.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
        "status" to when (state) {
          DownloadManager.STATUS_SUCCESSFUL -> "ready"
          DownloadManager.STATUS_FAILED -> if (reason == DownloadManager.ERROR_INSUFFICIENT_SPACE) "no-space" else "failed"
          DownloadManager.STATUS_PAUSED -> "waiting"
          else -> "downloading"
        },
      )
    }
  }

  @Synchronized
  @Suppress("DEPRECATION")
  fun start(url: String, manifestJson: String): Long? {
    status()?.let { previous ->
      val state = previous.getString("status")
      if (state == "downloading" || state == "waiting") return null
      remove(previous.getLong("id"))
    }
    // Keep raw APK bytes (and range offsets) the same on every request. Use app-specific
    // storage and keep the unverified payload out of the system Downloads UI.
    val request = DownloadManager.Request(Uri.parse(url).normalizeScheme())
      .setTitle(TITLE)
      .addRequestHeader("Accept-Encoding", "identity")
      .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, "godbot-${UUID.randomUUID()}.part")
      .setVisibleInDownloadsUi(false)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_HIDDEN)
    val id = manager.enqueue(request)
    if (id <= 0) throw IOException("Could not enqueue the update download.")
    if (!preferences.edit().putLong("id", id).putString("manifest", manifestJson).commit()) {
      remove(id)
      throw IOException("Could not save the update download.")
    }
    return id
  }

  @Synchronized
  fun remove(id: Long) {
    manager.remove(id)
    if (id == preferences.getLong("id", -1)) preferences.edit().clear().apply()
    stagedApk(id).delete()
    File(installerCache, "$id.tmp").delete()
  }

  /** Verify the exact bytes the installer will read, in the app's internal storage. */
  @Synchronized
  fun prepare(id: Long, size: Long, sha256: String): Boolean {
    if (!installerCache.isDirectory && !installerCache.mkdirs()) throw IOException("Could not create the update cache.")
    val temp = File(installerCache, "$id.tmp")
    val digest = MessageDigest.getInstance("SHA-256")
    var bytesRead = 0L
    val downloaded = try {
      manager.openDownloadedFile(id)
    } catch (_: FileNotFoundException) {
      return false
    }
    try {
      ParcelFileDescriptor.AutoCloseInputStream(downloaded).use { input ->
        temp.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            bytesRead += read
            if (bytesRead > size) return false
            digest.update(buffer, 0, read)
            output.write(buffer, 0, read)
          }
        }
      }
      if (bytesRead != size || digest.digest().joinToString("") { "%02x".format(it) } != sha256) return false
      if (!temp.renameTo(stagedApk(id))) throw IOException("Could not save the verified update.")
      return true
    } finally {
      temp.delete()
    }
  }

  fun openInstaller(activity: Activity, id: Long): Boolean {
    // A system popup can take the window focus while Godbot is still in the foreground.
    val lifecycle = (activity as? LifecycleOwner)?.lifecycle
    if (lifecycle?.currentState != Lifecycle.State.RESUMED ||
      context.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true ||
      context.getSystemService(PowerManager::class.java)?.isInteractive != true
    ) return false
    val file = stagedApk(id)
    if (!file.isFile) throw IOException("The verified update is missing.")
    val uri = FileProvider.getUriForFile(context, context.packageName + ".godbot.files", file)
    activity.startActivity(
      Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, APK_MIME)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
    )
    return true
  }

  private fun stagedApk(id: Long) = File(installerCache, "$id.apk")
}
