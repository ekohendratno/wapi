const cron = require("node-cron");
const { generateGroupID } = require("./Generate");

class CronGroupManager {
  constructor(pool, sessionManager) {
    this.pool = pool;
    this.sessionManager = sessionManager;
    this.isProcessing = false;
  }

  async initCrons() {
    console.log("Initializing cron group jobs...");
    cron.schedule("*/1 * * * *", async () => {
      if (this.isProcessing) {
        console.log("Cron is still running, skipping this cycle...");
        return;
      }

      this.isProcessing = true;

      try {
        console.log(
          "Running cron job to fetch and insert groups with /register messages..."
        );
        const sessions = this.sessionManager.getAllSessions();

        for (const [deviceKey, session] of Object.entries(sessions)) {
          try {
            const client = session.socket;

            if (!client) {
              console.log(`Device ${deviceKey} is not connected. Skipping...`);
              continue;
            }

            const participatingGroups =
              await client.groupFetchAllParticipating();
            console.log(
              `Found ${
                Object.keys(participatingGroups).length
              } groups for device ${deviceKey}`
            );

            for (const [groupId, groupData] of Object.entries(
              participatingGroups
            )) {
              try {
                // group_id di DB HARUS berisi JID penuh (mis. 123456789@g.us)
                // supaya validasi isValidGroupId di MessageManager/CronManager lolos.
                const cleanGroupId = groupId.replace("@g.us", "");
                const groupName = groupData?.subject || "Unknown Group";

                // Cek apakah grup sudah terdaftar untuk device ini.
                const [existing] = await this.pool.query(
                  "SELECT id FROM `groups` WHERE group_id = ? AND device_key = ?",
                  [groupId, deviceKey],
                );

                if (existing.length) {
                  continue;
                }

                // Cari pesan /register terakhir di grup ini (backfill untuk
                // kasus bot tidak online saat pesan /register masuk).
                const messages = await client.loadMessages(groupId, 50);
                const lastRegisterMessage = [...messages]
                  .reverse()
                  .find(
                    (msg) =>
                      typeof msg.message?.conversation === "string" &&
                      msg.message.conversation.trim().toLowerCase() ===
                        "/register",
                  );

                if (!lastRegisterMessage) {
                  continue;
                }

                const group_key = generateGroupID();
                const registeredAt =
                  lastRegisterMessage.messageTimestamp
                    ? new Date(
                        Number(lastRegisterMessage.messageTimestamp) * 1000,
                      )
                    : new Date();

                await this.pool.query(
                  "INSERT INTO `groups` (group_id, group_key, name, device_key, registered_at) VALUES (?, ?, ?, ?, ?)",
                  [groupId, group_key, groupName, deviceKey, registeredAt],
                );

                console.log(
                  `🟢 Group registered via cron: ${group_key} (${groupName}, ${groupId})`
                );

                // Beri tahu user bahwa grup sudah terdaftar beserta group_key-nya.
                try {
                  await client.sendMessage(groupId, {
                    text: `Grup/Channel berhasil terdaftar: *${group_key}*\nGunakan group_key ini di API Anda untuk kirim ke grup ini.`,
                  });
                } catch (notifyErr) {
                  console.warn(
                    `⚠️ Gagal kirim konfirmasi registrasi grup ${groupId}: ${notifyErr.message}`,
                  );
                }
              } catch (groupError) {
                console.error(
                  `Error processing group ${groupId}:`,
                  groupError.message,
                );
              }
            }
          } catch (sessionError) {
            console.error(
              `Error processing session ${deviceKey}:`,
              sessionError.message,
            );
          }
        }
      } catch (error) {
        console.error("Error in cron job:", error.message);
      } finally {
        this.isProcessing = false;
      }
    });
  }
}

module.exports = CronGroupManager;