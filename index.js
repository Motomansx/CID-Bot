const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  Events,
  ChannelType,
  PermissionFlagsBits,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder,
  AttachmentBuilder,
  MessageFlags
} = require("discord.js");

const { Pool } = require("pg");

// ==================================================
// CONFIGURATION
// ==================================================

for (const key of ["DISCORD_TOKEN", "GUILD_ID", "DATABASE_URL"]) {
  if (!process.env[key]) {
    throw new Error(`Missing ${key}.`);
  }
}

const PANEL_IMAGE_URL =
  "https://cdn.discordapp.com/attachments/1573679774310735882/1585178196071026718/IMG_9968.png?ex=6b2cb7bd&is=6b2b663d&hm=f930b8cc0b4b1fca59ff264140330ff97ac27dc1e679c38f73ac051bbe83f9fb&";

const MONITOR_CHANNEL_ID = process.env.MONITOR_CHANNEL_ID || null;
const MONITOR_POLL_MS = 3 * 60 * 1000;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("railway")
    ? { rejectUnauthorized: false }
    : undefined
});

// ==================================================
// ROLE IDS
// ==================================================

const R = {
  CID_HQ: "1573195462079418498",
  OCI_HICOM: "1582053114930925699",

  IOD_DC: "1582111043893854320",
  IOD_STAFF: "1582116603078778940",

  PRD_ONE: "1582111697039130705",
  PRD_TWO: "1582117001076150373"
};

// ==================================================
// CATEGORIES & TICKET TYPES
// ==================================================

const CATEGORY_NAMES = [
  "IOD TICKETS",
  "PRD TICKETS",
  "OSI TICKETS",
  "OOS TICKETS",
  "CID HQ TICKETS",
  "CLOSED TICKETS"
];

const TICKET_TYPES = {
  "general-report": { label: "General Report", office: "IOD" },
  "public-inquiry": { label: "Public Inquiry", office: "PRD" },
  "ban-request": { label: "Ban Request", office: "PRD" },
  "senior-leadership-report": { label: "Senior Leadership Report", office: "OSI" },
  "cid-agent-report": { label: "CID Agent Report", office: "CID HQ" },
  "sensitive-report": { label: "Sensitive Report", office: "OSI" },
  "background-check": { label: "Background Check Request", office: "OSI" }
};

// ==================================================
// EMBEDS & COMPONENTS
// ==================================================

const COLORS = {
  DARK: 0x000000,
  SUCCESS: 0x15803d,
  WARN: 0xb45309,
  CLOSED: 0x991b1b
};

function makeEmbed({
  title,
  description,
  color = COLORS.DARK,
  fields = [],
  footer,
  thumbnail,
  image,
  timestamp = true
}) {
  const embed = new EmbedBuilder().setColor(color);
  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  if (fields.length) embed.addFields(fields);
  if (footer) embed.setFooter({ text: footer });
  if (thumbnail) embed.setThumbnail(thumbnail);
  if (image) embed.setImage(image);
  if (timestamp) embed.setTimestamp();
  return embed;
}

function buildTicketActionRows() {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("cid_ticket_close")
      .setLabel("Close")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("cid_ticket_close_reason")
      .setLabel("Close With Reason")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("cid_ticket_claim")
      .setLabel("Claim")
      .setEmoji("🙋")
      .setStyle(ButtonStyle.Success)
  );

  return [row1, row2];
}

// ==================================================
// SLASH COMMANDS (SINGLE SOURCE OF TRUTH)
// ==================================================

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether CID Bot is operational."),
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Post the CID ticket panel."),
  new SlashCommandBuilder()
    .setName("claim")
    .setDescription("Claim the current ticket."),
  new SlashCommandBuilder()
    .setName("unclaim")
    .setDescription("Remove your ticket claim."),
  new SlashCommandBuilder()
    .setName("assign")
    .setDescription("Assign an investigator to the ticket.")
    .addUserOption(o =>
      o.setName("user").setDescription("Investigator to assign.").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("close")
    .setDescription("Close the current ticket.")
    .addStringOption(o =>
      o.setName("reason").setDescription("Optional close reason.").setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName("rename")
    .setDescription("Rename the current ticket.")
    .addStringOption(o =>
      o.setName("name").setDescription("New channel name.").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Add a member to the ticket.")
    .addUserOption(o =>
      o.setName("user").setDescription("Member to add.").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a member from the ticket.")
    .addUserOption(o =>
      o.setName("user").setDescription("Member to remove.").setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("archive")
    .setDescription("View archived CID ticket transcripts (CID HQ only).")
    .addSubcommand(sub =>
      sub.setName("list").setDescription("List recent closed tickets.")
    )
    .addSubcommand(sub =>
      sub
        .setName("view")
        .setDescription("Pull up a closed ticket transcript by ID.")
        .addIntegerOption(o =>
          o.setName("id").setDescription("Ticket number (e.g. 12).").setRequired(true)
        )
    ),
  new SlashCommandBuilder()
    .setName("purge-categories")
    .setDescription("Delete all CID ticket categories and their channels (CID HQ only)."),
  new SlashCommandBuilder()
    .setName("monitor")
    .setDescription("Manage Roblox group monitoring.")
    .addSubcommand(sub =>
      sub
        .setName("add")
        .setDescription("Add a Roblox group ID to monitor.")
        .addStringOption(o =>
          o.setName("group_id").setDescription("Roblox group ID.").setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName("remove")
        .setDescription("Remove a Roblox group ID from monitoring.")
        .addStringOption(o =>
          o.setName("group_id").setDescription("Roblox group ID.").setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName("list")
        .setDescription("List monitored Roblox groups.")
    )
    .addSubcommand(sub =>
      sub
        .setName("check")
        .setDescription("Run a monitor poll right now.")
    )
].map(c => c.toJSON());

// ==================================================
// DATABASE
// ==================================================

async function initializeDatabase() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS cid_tickets (
      id SERIAL PRIMARY KEY,
      channel_id TEXT UNIQUE NOT NULL,
      opener_id TEXT NOT NULL,
      office TEXT NOT NULL,
      ticket_type TEXT NOT NULL,
      assigned_to TEXT,
      claimed_by TEXT,
      close_reason TEXT,
      transcript TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      closed_at TIMESTAMP
    )
  `);

  await db.query(`
    ALTER TABLE cid_tickets
    ADD COLUMN IF NOT EXISTS close_reason TEXT
  `);

  await db.query(`
    ALTER TABLE cid_tickets
    ADD COLUMN IF NOT EXISTS transcript TEXT
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS roblox_group_monitors (
      group_id TEXT PRIMARY KEY,
      group_name TEXT,
      last_shout TEXT,
      last_shout_poster TEXT,
      last_member_count INTEGER,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const envGroups = (process.env.ROBLOX_GROUP_IDS || "")
    .split(",")
    .map(g => g.trim())
    .filter(Boolean);

  for (const groupId of envGroups) {
    await db.query(
      `INSERT INTO roblox_group_monitors (group_id)
       VALUES ($1)
       ON CONFLICT (group_id) DO NOTHING`,
      [groupId]
    );
  }
}

// ==================================================
// TRANSCRIPT BUILDER
// ==================================================

async function buildTranscript(channel) {
  let lastId;
  const messages = [];

  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, before: lastId });
    if (!batch.size) break;
    messages.push(...batch.values());
    lastId = batch.last().id;
    if (batch.size < 100) break;
  }

  messages.reverse();

  return messages
    .map(m => {
      const time = m.createdAt.toISOString();
      const author = m.author?.tag || "Unknown";
      const content = m.content || "";
      const attachments = m.attachments.size
        ? ` [Attachments: ${[...m.attachments.values()].map(a => a.url).join(", ")}]`
        : "";
      return `[${time}] ${author}: ${content}${attachments}`;
    })
    .join("\n");
}

// ==================================================
// ROBLOX GROUP MONITOR
// ==================================================

let monitorInterval = null;
let monitorRunning = false;

async function pollRobloxGroups({ forceAlert = false } = {}) {
  if (monitorRunning) return;
  monitorRunning = true;

  try {
    if (!MONITOR_CHANNEL_ID) return;

    const channel = await client.channels.fetch(MONITOR_CHANNEL_ID).catch(() => null);
    if (!channel) return;

    const rowsRes = await db.query("SELECT * FROM roblox_group_monitors ORDER BY group_id ASC");
    const monitors = rowsRes.rows;
    if (!monitors.length) return;

    for (const row of monitors) {
      const res = await fetch(`https://groups.roblox.com/v1/groups/${row.group_id}`);
      if (!res.ok) continue;

      const data = await res.json();
      const groupName = data.name || row.group_id;
      const shoutBody = data.shout?.body || null;
      const shoutPoster = data.shout?.poster?.username || "Unknown";
      const memberCount = typeof data.memberCount === "number" ? data.memberCount : null;

      const isFirstRun =
        row.last_member_count === null &&
        row.last_shout === null &&
        row.group_name === null;

      if (!isFirstRun) {
        if (shoutBody !== row.last_shout) {
          await channel.send({
            embeds: [
              makeEmbed({
                title: "Roblox Group Shout Updated",
                description: shoutBody ? `> ${shoutBody}` : "*Shout cleared*",
                fields: [
                  { name: "Group", value: `${groupName} (${row.group_id})`, inline: true },
                  { name: "Posted By", value: shoutPoster, inline: true }
                ],
                color: COLORS.WARN
              })
            ]
          });
        }

        if (
          memberCount !== null &&
          row.last_member_count !== null &&
          memberCount !== row.last_member_count
        ) {
          const diff = memberCount - row.last_member_count;
          const sign = diff > 0 ? `+${diff}` : `${diff}`;
          await channel.send({
            embeds: [
              makeEmbed({
                title: "Roblox Group Member Shift",
                description: `**${groupName}** went from **${row.last_member_count}** to **${memberCount}** (${sign})`,
                color: diff > 0 ? COLORS.SUCCESS : COLORS.CLOSED
              })
            ]
          });
        }
      } else if (forceAlert) {
        await channel.send({
          embeds: [
            makeEmbed({
              title: "Roblox Group Baseline Recorded",
              description: `Now tracking **${groupName}** (${row.group_id}).`,
              fields: [
                { name: "Members", value: `${memberCount ?? "Unknown"}`, inline: true },
                { name: "Shout", value: shoutBody || "*None*", inline: false }
              ]
            })
          ]
        });
      }

      await db.query(
        `UPDATE roblox_group_monitors
         SET group_name = $2,
             last_shout = $3,
             last_shout_poster = $4,
             last_member_count = $5,
             updated_at = CURRENT_TIMESTAMP
         WHERE group_id = $1`,
        [row.group_id, groupName, shoutBody, shoutPoster, memberCount]
      );
    }
  } catch (err) {
    console.error("Roblox monitor error:", err);
  } finally {
    monitorRunning = false;
  }
}

// ==================================================
// CATEGORIES & PERMISSIONS
// ==================================================

async function getCategories(guild) {
  const categories = {};

  for (const name of CATEGORY_NAMES) {
    let category = guild.channels.cache.find(
      ch => ch.type === ChannelType.GuildCategory && ch.name === name
    );

    if (!category) {
      category = await guild.channels.create({
        name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel]
          }
        ]
      });
    }

    categories[name] = category;
  }

  return categories;
}

const hasRole = (member, roleId) => member.roles.cache.has(roleId);
const isCIDHQ = member => hasRole(member, R.CID_HQ);
const isIODLeadership = member => hasRole(member, R.IOD_DC) || hasRole(member, R.IOD_STAFF);
const isPRDStaff = member => hasRole(member, R.PRD_ONE) || hasRole(member, R.PRD_TWO);

function getOfficeRoles(office) {
  if (office === "IOD") return [R.IOD_DC, R.IOD_STAFF];
  if (office === "PRD") return [R.PRD_ONE, R.PRD_TWO];
  return [];
}

function getTicketPing(office) {
  if (office === "PRD") {
    return `<@&${R.PRD_ONE}> <@&${R.PRD_TWO}>`;
  }
  if (office === "IOD") {
    return `<@&${R.IOD_DC}> <@&${R.IOD_STAFF}>`;
  }
  return `<@&${R.CID_HQ}>`;
}

function getAllowedMentionRoles(office) {
  if (office === "PRD") {
    return [R.PRD_ONE, R.PRD_TWO];
  }
  if (office === "IOD") {
    return [R.IOD_DC, R.IOD_STAFF];
  }
  return [R.CID_HQ, ...getOfficeRoles(office)];
}

function canSeeTicket(member, ticket) {
  if (isCIDHQ(member)) return true;
  if (member.id === ticket.opener_id || member.id === ticket.assigned_to) return true;
  if (ticket.office === "IOD") return isIODLeadership(member) || hasRole(member, R.OCI_HICOM);
  if (ticket.office === "PRD") return isPRDStaff(member);
  return false;
}

function canManageTicket(member, ticket) {
  if (isCIDHQ(member)) return true;
  if (ticket.status !== "open") return false;
  if (ticket.office === "IOD") return isIODLeadership(member) || member.id === ticket.assigned_to;
  if (ticket.office === "PRD") return isPRDStaff(member);
  return false;
}

async function getTicket(channelId) {
  const res = await db.query("SELECT * FROM cid_tickets WHERE channel_id = $1", [channelId]);
  return res.rows[0] || null;
}

async function resolveTicketContext(interaction, { requireOpenForNonHQ = true } = {}) {
  const ticket = await getTicket(interaction.channelId);
  if (!ticket) {
    await interaction.reply({
      content: "This channel is not a registered CID ticket.",
      flags: MessageFlags.Ephemeral
    });
    return null;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (!canSeeTicket(member, ticket)) {
    await interaction.reply({
      content: "You are not authorized to access this ticket.",
      flags: MessageFlags.Ephemeral
    });
    return null;
  }

  if (requireOpenForNonHQ && ticket.status !== "open" && !isCIDHQ(member)) {
    await interaction.reply({
      content: "This ticket is closed. Contact CID HQ for assistance.",
      flags: MessageFlags.Ephemeral
    });
    return null;
  }

  return { ticket, member };
}

// ==================================================
// SHARED TICKET ACTIONS (COMMANDS + BUTTONS + MODAL)
// ==================================================

async function claimTicket(interaction, member, ticket) {
  if (!canManageTicket(member, ticket)) {
    return interaction.reply({
      content: "You are not authorized to claim this ticket.",
      flags: MessageFlags.Ephemeral
    });
  }

  const res = await db.query(
    `UPDATE cid_tickets
     SET claimed_by = $1
     WHERE channel_id = $2 AND (claimed_by IS NULL OR claimed_by = $1)
     RETURNING claimed_by`,
    [interaction.user.id, interaction.channelId]
  );

  if (!res.rowCount) {
    return interaction.reply({
      content: "This ticket has already been claimed.",
      flags: MessageFlags.Ephemeral
    });
  }

  return interaction.reply({
    embeds: [
      makeEmbed({
        title: "Ticket Claimed",
        description: `Ticket claimed by ${interaction.user}.`,
        color: COLORS.SUCCESS
      })
    ]
  });
}

async function closeTicket(interaction, member, ticket, reason = null) {
  if (!canManageTicket(member, ticket)) {
    return interaction.reply({
      content: "You are not authorized to close this ticket.",
      flags: MessageFlags.Ephemeral
    });
  }

  if (ticket.status === "closed") {
    return interaction.reply({
      content: "This ticket is already closed.",
      flags: MessageFlags.Ephemeral
    });
  }

  const channel = interaction.channel;
  const transcript = await buildTranscript(channel).catch(() => "Transcript unavailable.");

  await db.query(
    `UPDATE cid_tickets
     SET status = 'closed',
         close_reason = $2,
         transcript = $3,
         closed_at = CURRENT_TIMESTAMP
     WHERE channel_id = $1`,
    [interaction.channelId, reason, transcript]
  );

  const fields = [{ name: "Closed By", value: `${interaction.user}`, inline: true }];
  if (reason) fields.push({ name: "Reason", value: reason, inline: false });

  await interaction.reply({
    embeds: [
      makeEmbed({
        title: "Ticket Closed & Archived",
        description: "Transcript saved to `/archive`. This channel will be deleted in 5 seconds.",
        fields,
        color: COLORS.CLOSED
      })
    ]
  });

  setTimeout(() => {
    channel.delete().catch(() => {});
  }, 5000);
}

// ==================================================
// CREATE TICKET
// ==================================================

async function createTicket(interaction, typeKey) {
  const type = TICKET_TYPES[typeKey];
  if (!type) {
    return interaction.reply({ content: "Invalid ticket type.", flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const existing = await db.query(
    `SELECT id FROM cid_tickets WHERE opener_id = $1 AND status = 'open'`,
    [interaction.user.id]
  );

  if (existing.rows.length >= 2) {
    return interaction.editReply("You already have two active tickets.");
  }

  const guild = interaction.guild;
  const categories = await getCategories(guild);
  const category = categories[`${type.office} TICKETS`];

  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: interaction.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles
      ]
    },
    {
      id: R.CID_HQ,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ManageChannels
      ]
    }
  ];

  for (const roleId of getOfficeRoles(type.office)) {
    overwrites.push({
      id: roleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles
      ]
    });
  }

  let channel;
  try {
    channel = await guild.channels.create({
      name: "ticket-pending",
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites: overwrites
    });

    const inserted = await db.query(
      `INSERT INTO cid_tickets (channel_id, opener_id, office, ticket_type)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [channel.id, interaction.user.id, type.office, type.label]
    );

    const number = String(inserted.rows[0].id).padStart(4, "0");
    await channel.setName(`ticket-${number}`);

    const ticketEmbed = makeEmbed({
      title: `CID Ticket #${number}`,
      description:
        "Please provide relevant information and supporting evidence.\n\n" +
        "*An allegation does not establish guilt. All submissions must be handled impartially and confidentially.*",
      fields: [
        { name: "Type", value: type.label, inline: true },
        { name: "Opened By", value: `${interaction.user}`, inline: true }
      ],
      footer: "US Army CID • Case Intake"
    });

    await channel.send({
      content: getTicketPing(type.office),
      embeds: [ticketEmbed],
      components: buildTicketActionRows(),
      allowedMentions: {
        users: [interaction.user.id],
        roles: getAllowedMentionRoles(type.office)
      }
    });

    return interaction.editReply({
      embeds: [
        makeEmbed({
          title: "Ticket Created",
          description: `Your ticket has been opened: ${channel}`,
          color: COLORS.SUCCESS,
          timestamp: false
        })
      ]
    });
  } catch (err) {
    if (channel) await channel.delete().catch(() => {});
    throw err;
  }
}

// ==================================================
// STARTUP
// ==================================================

client.once(Events.ClientReady, async readyClient => {
  console.log(`${readyClient.user.tag} is online.`);

  try {
    await initializeDatabase();

    const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

    // Clear stale global slash commands so duplicates don't show up
    await rest.put(
      Routes.applicationCommands(readyClient.user.id),
      { body: [] }
    );

    await rest.put(
      Routes.applicationGuildCommands(readyClient.user.id, process.env.GUILD_ID),
      { body: commands }
    );

    for (const guild of readyClient.guilds.cache.values()) {
      await getCategories(guild);
    }

    if (!monitorInterval) {
      monitorInterval = setInterval(() => pollRobloxGroups(), MONITOR_POLL_MS);
      pollRobloxGroups();
    }

    console.log("CID bot ready (global duplicates cleared, guild commands synced, monitor active).");
  } catch (err) {
    console.error("Startup error:", err);
  }
});

// ==================================================
// INTERACTION HANDLER
// ==================================================

client.on(Events.InteractionCreate, async interaction => {
  try {
    // Select menu: open ticket
    if (interaction.isStringSelectMenu() && interaction.customId === "cid_ticket_create") {
      return createTicket(interaction, interaction.values[0]);
    }

    // Buttons: Claim / Close / Close With Reason
    if (interaction.isButton()) {
      if (interaction.customId === "cid_ticket_claim") {
        const ctx = await resolveTicketContext(interaction);
        if (!ctx) return;
        return claimTicket(interaction, ctx.member, ctx.ticket);
      }

      if (interaction.customId === "cid_ticket_close") {
        const ctx = await resolveTicketContext(interaction);
        if (!ctx) return;
        return closeTicket(interaction, ctx.member, ctx.ticket, null);
      }

      if (interaction.customId === "cid_ticket_close_reason") {
        const ctx = await resolveTicketContext(interaction);
        if (!ctx) return;

        if (!canManageTicket(ctx.member, ctx.ticket)) {
          return interaction.reply({
            content: "You are not authorized to close this ticket.",
            flags: MessageFlags.Ephemeral
          });
        }

        const modal = new ModalBuilder()
          .setCustomId("cid_close_reason_modal")
          .setTitle("Close Ticket With Reason");

        const reasonInput = new TextInputBuilder()
          .setCustomId("close_reason_input")
          .setLabel("Reason for closing")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(500);

        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        return interaction.showModal(modal);
      }
    }

    // Modal submit: Close With Reason
    if (interaction.isModalSubmit() && interaction.customId === "cid_close_reason_modal") {
      const ctx = await resolveTicketContext(interaction);
      if (!ctx) return;
      const reason = interaction.fields.getTextInputValue("close_reason_input").trim();
      return closeTicket(interaction, ctx.member, ctx.ticket, reason);
    }

    if (!interaction.isChatInputCommand()) return;

    const member = await interaction.guild.members.fetch(interaction.user.id);

    if (interaction.commandName === "ping") {
      return interaction.reply({
        embeds: [
          makeEmbed({
            title: "CID Bot Status",
            description: "CID Bot is operational. 🕵️",
            color: COLORS.SUCCESS,
            timestamp: false
          })
        ],
        flags: MessageFlags.Ephemeral
      });
    }

    if (interaction.commandName === "panel") {
      if (!isCIDHQ(member)) {
        return interaction.reply({
          content: "You are not authorized to post the CID panel.",
          flags: MessageFlags.Ephemeral
        });
      }

      const menu = new StringSelectMenuBuilder()
        .setCustomId("cid_ticket_create")
        .setPlaceholder("Select a CID service...")
        .addOptions(
          Object.entries(TICKET_TYPES).map(([key, value]) => ({
            label: value.label,
            value: key,
            description: "Submit a CID ticket."
          }))
        );

      const panelEmbed = makeEmbed({
        title: "<:CID_4:1573192891600474182> UNITED STATES ARMY | CRIMINAL INVESTIGATION DIVISION",
        description:
          "Welcome to the official CID ticket system.\n\n" +
          "Select the appropriate service below to submit a report or request. " +
          "Provide accurate information and supporting evidence. Submissions are handled confidentially.",
        fields: [
          {
            name: "Available Services",
            value: Object.values(TICKET_TYPES)
              .map(t => `• **${t.label}**`)
              .join("\n")
          }
        ],
        thumbnail: PANEL_IMAGE_URL,
        footer: "CID Ticket Portal • Confidential",
        timestamp: false
      });

      return interaction.reply({
        embeds: [panelEmbed],
        components: [new ActionRowBuilder().addComponents(menu)]
      });
    }

    if (interaction.commandName === "archive") {
      if (!isCIDHQ(member)) {
        return interaction.reply({
          content: "You are not authorized to access ticket archives.",
          flags: MessageFlags.Ephemeral
        });
      }

      const sub = interaction.options.getSubcommand();

      if (sub === "list") {
        const res = await db.query(
          `SELECT id, ticket_type, opener_id, close_reason, closed_at
           FROM cid_tickets
           WHERE status = 'closed'
           ORDER BY closed_at DESC NULLS LAST, id DESC
           LIMIT 20`
        );

        const desc = res.rows.length
          ? res.rows
              .map(r => {
                const num = String(r.id).padStart(4, "0");
                const reason = r.close_reason ? ` — *${r.close_reason.slice(0, 60)}*` : "";
                return `• **#${num}** ${r.ticket_type} (<@${r.opener_id}>)${reason}`;
              })
              .join("\n")
          : "*No archived tickets found.*";

        return interaction.reply({
          embeds: [makeEmbed({ title: "CID Ticket Archives", description: desc })],
          flags: MessageFlags.Ephemeral
        });
      }

      if (sub === "view") {
        const id = interaction.options.getInteger("id");
        const res = await db.query(
          `SELECT id, ticket_type, opener_id, close_reason, transcript, closed_at
           FROM cid_tickets
           WHERE id = $1 AND status = 'closed'`,
          [id]
        );

        const row = res.rows[0];
        if (!row) {
          return interaction.reply({
            content: `No closed ticket found with ID **#${String(id).padStart(4, "0")}**.`,
            flags: MessageFlags.Ephemeral
          });
        }

        const num = String(row.id).padStart(4, "0");
        const file = new AttachmentBuilder(
          Buffer.from(row.transcript || "No messages recorded.", "utf-8"),
          { name: `ticket-${num}-transcript.txt` }
        );

        return interaction.reply({
          embeds: [
            makeEmbed({
              title: `Archive — Ticket #${num}`,
              fields: [
                { name: "Type", value: row.ticket_type, inline: true },
                { name: "Opened By", value: `<@${row.opener_id}>`, inline: true },
                { name: "Close Reason", value: row.close_reason || "*None*", inline: false }
              ]
            })
          ],
          files: [file],
          flags: MessageFlags.Ephemeral
        });
      }
    }

    if (interaction.commandName === "purge-categories") {
      if (!isCIDHQ(member)) {
        return interaction.reply({
          content: "You are not authorized to purge ticket categories.",
          flags: MessageFlags.Ephemeral
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      let deletedCategories = 0;
      let deletedChannels = 0;

      for (const name of CATEGORY_NAMES) {
        const category = interaction.guild.channels.cache.find(
          ch => ch.type === ChannelType.GuildCategory && ch.name === name
        );
        if (!category) continue;

        const children = interaction.guild.channels.cache.filter(
          ch => ch.parentId === category.id
        );
        for (const ch of children.values()) {
          await ch.delete().catch(() => {});
          deletedChannels++;
        }

        await category.delete().catch(() => {});
        deletedCategories++;
      }

      return interaction.editReply({
        embeds: [
          makeEmbed({
            title: "Categories Purged",
            description: `Deleted **${deletedCategories}** categories and **${deletedChannels}** channels.`,
            color: COLORS.SUCCESS
          })
        ]
      });
    }

    if (interaction.commandName === "monitor") {
      if (!isCIDHQ(member)) {
        return interaction.reply({
          content: "You are not authorized to manage monitors.",
          flags: MessageFlags.Ephemeral
        });
      }

      const sub = interaction.options.getSubcommand();

      if (sub === "add") {
        const groupId = interaction.options.getString("group_id").trim();
        if (!/^\d+$/.test(groupId)) {
          return interaction.reply({
            content: "Provide a numeric Roblox group ID.",
            flags: MessageFlags.Ephemeral
          });
        }

        await db.query(
          `INSERT INTO roblox_group_monitors (group_id)
           VALUES ($1)
           ON CONFLICT (group_id) DO NOTHING`,
          [groupId]
        );

        await pollRobloxGroups({ forceAlert: true });

        return interaction.reply({
          embeds: [
            makeEmbed({
              title: "Monitor Added",
              description: `Now monitoring Roblox group **${groupId}**.`,
              color: COLORS.SUCCESS
            })
          ],
          flags: MessageFlags.Ephemeral
        });
      }

      if (sub === "remove") {
        const groupId = interaction.options.getString("group_id").trim();
        const res = await db.query(
          "DELETE FROM roblox_group_monitors WHERE group_id = $1",
          [groupId]
        );

        return interaction.reply({
          content: res.rowCount
            ? `Removed Roblox group **${groupId}** from monitoring.`
            : `Group **${groupId}** was not in the monitor list.`,
          flags: MessageFlags.Ephemeral
        });
      }

      if (sub === "list") {
        const res = await db.query("SELECT * FROM roblox_group_monitors ORDER BY group_id ASC");
        const listText = res.rows.length
          ? res.rows
              .map(r => `• **${r.group_name || "Pending"}** (\`${r.group_id}\`) — ${r.last_member_count ?? "?"} members`)
              .join("\n")
          : "*No Roblox groups are currently monitored.*";

        return interaction.reply({
          embeds: [
            makeEmbed({
              title: "Monitored Roblox Groups",
              description: listText,
              footer: MONITOR_CHANNEL_ID
                ? `Alerts: #${MONITOR_CHANNEL_ID}`
                : "Alerts: MONITOR_CHANNEL_ID not set"
            })
          ],
          flags: MessageFlags.Ephemeral
        });
      }

      if (sub === "check") {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await pollRobloxGroups();
        return interaction.editReply("Monitor poll completed.");
      }
    }

    // Ticket-scoped slash commands
    const ctx = await resolveTicketContext(interaction);
    if (!ctx) return;
    const { ticket } = ctx;

    if (interaction.commandName === "claim") {
      return claimTicket(interaction, member, ticket);
    }

    if (interaction.commandName === "unclaim") {
      if (!isCIDHQ(member) && ticket.claimed_by !== interaction.user.id) {
        return interaction.reply({
          content: "You can only remove your own claim.",
          flags: MessageFlags.Ephemeral
        });
      }

      await db.query("UPDATE cid_tickets SET claimed_by = NULL WHERE channel_id = $1", [
        interaction.channelId
      ]);

      return interaction.reply({
        embeds: [
          makeEmbed({
            title: "Claim Removed",
            description: `Ticket claim removed by ${interaction.user}.`,
            color: COLORS.WARN
          })
        ]
      });
    }

    if (interaction.commandName === "assign") {
      if (!isCIDHQ(member) && !(ticket.office === "IOD" && isIODLeadership(member))) {
        return interaction.reply({
          content: "You are not authorized to assign this ticket.",
          flags: MessageFlags.Ephemeral
        });
      }

      const user = interaction.options.getUser("user");
      const target = await interaction.guild.members.fetch(user.id);

      if (
        !isCIDHQ(member) &&
        ticket.office === "IOD" &&
        !target.roles.cache.has(R.IOD_STAFF) &&
        !target.roles.cache.has(R.IOD_DC)
      ) {
        return interaction.reply({
          content: "The selected member must be authorized IOD staff.",
          flags: MessageFlags.Ephemeral
        });
      }

      await interaction.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true
      });

      await db.query("UPDATE cid_tickets SET assigned_to = $1 WHERE channel_id = $2", [
        user.id,
        interaction.channelId
      ]);

      return interaction.reply({
        content: `**<:CID_L:1573189205356580915> | Assigned.**\n-# cc. <@${user.id}>`,
        allowedMentions: { users: [user.id] }
      });
    }

    if (interaction.commandName === "close") {
      const reason = interaction.options.getString("reason")?.trim() || null;
      return closeTicket(interaction, member, ticket, reason);
    }

    if (interaction.commandName === "rename") {
      if (!canManageTicket(member, ticket)) {
        return interaction.reply({
          content: "You are not authorized to rename this ticket.",
          flags: MessageFlags.Ephemeral
        });
      }

      const name = interaction.options
        .getString("name")
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 90);

      if (!name) {
        return interaction.reply({
          content: "Please provide a valid channel name.",
          flags: MessageFlags.Ephemeral
        });
      }

      await interaction.channel.setName(name);
      return interaction.reply({
        embeds: [makeEmbed({ title: "Ticket Renamed", description: `Ticket renamed to **${name}**.` })]
      });
    }

    if (interaction.commandName === "add") {
      if (!canManageTicket(member, ticket)) {
        return interaction.reply({
          content: "You are not authorized to add members.",
          flags: MessageFlags.Ephemeral
        });
      }

      const user = interaction.options.getUser("user");
      await interaction.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true,
        SendMessages: ticket.status === "open",
        ReadMessageHistory: true,
        AttachFiles: ticket.status === "open"
      });

      return interaction.reply({
        embeds: [
          makeEmbed({
            title: "Member Added",
            description: `${user} has been added to this ticket.`,
            color: COLORS.SUCCESS
          })
        ]
      });
    }

    if (interaction.commandName === "remove") {
      if (!canManageTicket(member, ticket)) {
        return interaction.reply({
          content: "You are not authorized to remove members.",
          flags: MessageFlags.Ephemeral
        });
      }

      const user = interaction.options.getUser("user");
      if (user.id === ticket.opener_id) {
        return interaction.reply({
          content: "You cannot remove the ticket opener.",
          flags: MessageFlags.Ephemeral
        });
      }
      if (user.id === interaction.client.user.id) {
        return interaction.reply({
          content: "The bot cannot remove itself.",
          flags: MessageFlags.Ephemeral
        });
      }

      await interaction.channel.permissionOverwrites.delete(user.id);
      return interaction.reply({
        embeds: [
          makeEmbed({
            title: "Member Removed",
            description: `${user} has been removed from this ticket.`,
            color: COLORS.WARN
          })
        ]
      });
    }
  } catch (err) {
    console.error("Interaction error:", err);

    const payload = {
      content: "An error occurred. Please contact CID HQ.",
      flags: MessageFlags.Ephemeral
    };

    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
  }
});

// ==================================================
// LOGIN
// ==================================================

client.login(process.env.DISCORD_TOKEN);