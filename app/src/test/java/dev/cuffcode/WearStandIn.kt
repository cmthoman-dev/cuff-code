package dev.cuffcode

import android.app.Activity
import android.content.Context
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.NodeClient
import com.google.android.gms.wearable.Wearable
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/**
 * Wear's entry points, answered by a test's stand-in phone (the clients are mocks the test sets).
 * Wearable is instrumented for this in robolectric.properties.
 */
@Implements(Wearable::class)
class ShadowWearable {
    companion object {
        lateinit var nodes: NodeClient
        lateinit var messages: MessageClient
        lateinit var channels: ChannelClient

        @JvmStatic @Implementation fun getNodeClient(context: Context): NodeClient = nodes
        @JvmStatic @Implementation fun getMessageClient(context: Context): MessageClient = messages
        @JvmStatic @Implementation fun getChannelClient(context: Context): ChannelClient = channels
        @JvmStatic @Implementation fun getNodeClient(activity: Activity): NodeClient = nodes
        @JvmStatic @Implementation fun getMessageClient(activity: Activity): MessageClient = messages
        @JvmStatic @Implementation fun getChannelClient(activity: Activity): ChannelClient = channels
    }
}
