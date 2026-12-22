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
  EmbedBuilder,
  MessageFlags
} = require("discord.js");

const { Pool } = require("pg");

// ==================================================
// CONFIGURATION
// ==================================================

if (!process.env.DISCORD_TOKEN) {
  throw new Error("Missing DISCORD_TOKEN.");
}

if (!process.env.GUILD_ID) {
  throw new Error("Missing GUILD_ID.");
}

if (!process.env.DATABASE_URL) {
  throw new Error("Missing DATABASE_URL.");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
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
// CATEGORIES
// ==================================================

const CATEGORY_NAMES = [
  "IOD TICKETS",
  "PRD TICKETS",
  "OSI TICKETS",
  "OOS TICKETS",
  "CID HQ TICKETS",
  "CLOSED TICKETS"
];

// ==================================================
// TICKET TYPES
// ==================================================

const TICKET_TYPES = {
  "general-report": {
    label: "General Report",
    office: "IOD"
  },

  "public-inquiry": {
    label: "Public Inquiry",
    office: "PRD"
  },

  "ban-request": {
    label: "Ban Request",
    office: "PRD"
  },

  "senior-leadership-report": {
    label: "Senior Leadership Report",
    office: "OSI"
  },

  "cid-agent-report": {
    label: "CID Agent Report",
    office: "CID HQ"
  },

  "sensitive-report": {
    label: "Sensitive Report",
    office: "OSI"
  },

  "background-check": {
    label: "Background Check Request",
    office: "OSI"
  }
};

// ==================================================
// EMBED HELPERS
// ==================================================

const COLORS = {
  CID: 0x1f2937,
  SUCCESS: 0x15803d,
  WARN: 0xb45309,
  CLOSED: 0x991b1b
};

function makeEmbed({
  title,
  description,
  color = COLORS.CID,
  fields = [],
  footer,
  timestamp = true
}) {
  const embed = new EmbedBuilder().setColor(color);
  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  if (fields.length) embed.addFields(fields);
  if (footer) embed.setFooter({ text: footer });
  if (timestamp) embed.setTimestamp();
  return embed;
}

// ==================================================
// SLASH COMMANDS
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
    .addUserOption(option =>
      option.setName("user")
        .setDescription("Investigator to assign.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("close")
    .setDescription("Close the current ticket."),

  new SlashCommandBuilder()
    .setName("rename")
    .setDescription("Rename the current ticket.")
    .addStringOption(option =>
      option.setName("name")
        .setDescription("New channel name.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Add a member to the ticket.")
    .addUserOption(option =>
      option.setName("user")
        .setDescription("Member to add.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a member from the ticket.")
    .addUserOption(option =>
      option.setName("user")
        .setDescription("Member to remove.")
        .setRequired(true)
    )
].map(command => command.toJSON());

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
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      closed_at TIMESTAMP
    )
  `);

  await db.query(`
    ALTER TABLE cid_tickets
    ADD COLUMN IF NOT EXISTS assigned_to TEXT
  `);

  await db.query(`
    ALTER TABLE cid_tickets
    ADD COLUMN IF NOT EXISTS claimed_by TEXT
  `);

  await db.query(`
    ALTER TABLE cid_tickets
    ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP
  `);
}

// ==================================================
// AUTOMATIC CATEGORY CREATION
// ==================================================

async function getCategories(guild) {
  const categories = {};

  for (const name of CATEGORY_NAMES) {
    let category = guild.channels.cache.find(
      channel =>
        channel.type === ChannelType.GuildCategory &&
        channel.name === name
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

      console.log(`Created category: ${name}`);
    }

    categories[name] = category;
  }

  return categories;
}

// ==================================================
// PERMISSION HELPERS
// ==================================================

function hasRole(member, roleId) {
  return member.roles.cache.has(roleId);
}

function isCIDHQ(member) {
  return hasRole(member, R.CID_HQ);
}

function isIODLeadership(member) {
  return (
    hasRole(member, R.IOD_DC) ||
    hasRole(member, R.IOD_STAFF)
  );
}

function isPRDStaff(member) {
  return (
    hasRole(member, R.PRD_ONE) ||
    hasRole(member, R.PRD_TWO)
  );
}

function canSeeTicket(member, ticket) {
  if (isCIDHQ(member)) return true;

  if (ticket.office === "IOD") {
    return (
      isIODLeadership(member) ||
      hasRole(member, R.OCI_HICOM) ||
      member.id === ticket.assigned_to ||
      member.id === ticket.opener_id
    );
  }

  if (ticket.office === "PRD") {
    return (
      isPRDStaff(member) ||
      hasRole(member, R.OCI_HICOM) ||
      member.id === ticket.opener_id
    );
  }

  return member.id === ticket.opener_id;
}

function canManageTicket(member, ticket) {
  if (isCIDHQ(member)) return true;

  if (ticket.status !== "open") return false;

  if (ticket.office === "IOD") {
    return (
      isIODLeadership(member) ||
      member.id === ticket.assigned_to
    );
  }

  if (ticket.office === "PRD") {
    return isPRDStaff(member);
  }

  return false;
}

function getOfficeRoles(office) {
  if (office === "IOD") {
    return [
      R.IOD_DC,
      R.IOD_STAFF,
      R.OCI_HICOM
    ];
  }

  if (office === "PRD") {
    return [
      R.PRD_ONE,
      R.PRD_TWO,
      R.OCI_HICOM
    ];
  }

  return [];
}

// ==================================================
// DATABASE TICKET LOOKUP
// ==================================================

async function getTicket(channelId) {
  const result = await db.query(
    "SELECT * FROM cid_tickets WHERE channel_id = $1",
    [channelId]
  );

  return result.rows[0] || null;
}

async function ticketCommandAccess(interaction) {
  const ticket = await getTicket(interaction.channelId);

  if (!ticket) {
    await interaction.reply({
      content: "This channel is not a registered CID ticket.",
      flags: MessageFlags.Ephemeral
    });

    return null;
  }

  const member = await interaction.guild.members.fetch(
    interaction.user.id
  );

  if (!canSeeTicket(member, ticket)) {
    await interaction.reply({
      content: "You are not authorized to access this ticket.",
      flags: MessageFlags.Ephemeral
    });

    return null;
  }

  if (
    ticket.status !== "open" &&
    !isCIDHQ(member)
  ) {
    await interaction.reply({
      content: "This ticket is closed. Contact CID HQ for assistance.",
      flags: MessageFlags.Ephemeral
    });

    return null;
  }

  return { ticket, member };
}

// ==================================================
// CREATE TICKET
// ==================================================

async function createTicket(interaction, typeKey) {
  const type = TICKET_TYPES[typeKey];

  if (!type) {
    return interaction.reply({
      content: "Invalid ticket type.",
      flags: MessageFlags.Ephemeral
    });
  }

  await interaction.deferReply({
    flags: MessageFlags.Ephemeral
  });

  const existing = await db.query(
    `SELECT id FROM cid_tickets
     WHERE opener_id = $1 AND status = 'open'`,
    [interaction.user.id]
  );

  if (existing.rows.length >= 2) {
    return interaction.editReply(
      "You already have two active tickets."
    );
  }

  const guild = interaction.guild;
  const categories = await getCategories(guild);
  const category = categories[`${type.office} TICKETS`];

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionFlagsBits.ViewChannel]
    },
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

    const result = await db.query(
      `INSERT INTO cid_tickets
       (channel_id, opener_id, office, ticket_type)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [
        channel.id,
        interaction.user.id,
        type.office,
        type.label
      ]
    );

    const number = String(result.rows[0].id).padStart(4, "0");

    await channel.setName(`ticket-${number}`);

    let ping = `<@&${R.CID_HQ}>`;

    if (type.office === "IOD") {
      ping += ` <@&${R.IOD_STAFF}> <@&${R.OCI_HICOM}>`;
    }

    if (type.office === "PRD") {
      ping += ` <@&${R.PRD_ONE}> <@&${R.PRD_TWO}> <@&${R.OCI_HICOM}>`;
    }

    const ticketEmbed = makeEmbed({
      title: `CID Ticket #${number}`,
      description:
        "Please provide relevant information and supporting evidence.\n\n" +
        "*An allegation does not establish guilt. All submissions must be handled impartially and confidentially.*",
      fields: [
        { name: "Type", value: type.label, inline: true },
        { name: "Office", value: type.office, inline: true },
        { name: "Opened By", value: `${interaction.user}`, inline: true }
      ],
      footer: "US Army CID • Case Intake"
    });

    await channel.send({
      content: ping,
      embeds: [ticketEmbed],
      allowedMentions: {
        users: [interaction.user.id],
        roles: [
          R.CID_HQ,
          ...getOfficeRoles(type.office)
        ]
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

  } catch (error) {
    if (channel) {
      await channel.delete().catch(() => {});
    }

    throw error;
  }
}

// ==================================================
// STARTUP
// ==================================================

client.once(Events.ClientReady, async readyClient => {
  console.log(`${readyClient.user.tag} is online.`);

  try {
    await initializeDatabase();

    const rest = new REST({ version: "10" })
      .setToken(process.env.DISCORD_TOKEN);

    await rest.put(
      Routes.applicationGuildCommands(
        readyClient.user.id,
        process.env.GUILD_ID
      ),
      { body: commands }
    );

    for (const guild of readyClient.guilds.cache.values()) {
      await getCategories(guild);
    }

    console.log("CID database initialized.");
    console.log("CID categories checked.");
    console.log("CID commands registered.");
    console.log("CID HQ administrator access enabled.");

  } catch (error) {
    console.error("Startup error:", error);
  }
});

// ==================================================
// INTERACTION HANDLER
// ==================================================

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (
      interaction.isStringSelectMenu() &&
      interaction.customId === "cid_ticket_create"
    ) {
      return createTicket(
        interaction,
        interaction.values[0]
      );
    }

    if (!interaction.isChatInputCommand()) return;

    const member = await interaction.guild.members.fetch(
      interaction.user.id
    );

    // PING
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

    // PANEL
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
            description: `Submit a request to ${value.office}.`
          }))
        );

      const row = new ActionRowBuilder()
        .addComponents(menu);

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
              .map(t => `• **${t.label}** — ${t.office}`)
              .join("\n")
          }
        ],
        footer: "CID Ticket Portal • Confidential",
        timestamp: false
      });

      return interaction.reply({
        embeds: [panelEmbed],
        components: [row]
      });
    }

    // REMAINING COMMANDS REQUIRE A REGISTERED TICKET
    const access = await ticketCommandAccess(interaction);

    if (!access) return;

    const { ticket } = access;

    // CLAIM
    if (interaction.commandName === "claim") {
      if (!canManageTicket(member, ticket)) {
        return interaction.reply({
          content: "You are not authorized to claim this ticket.",
          flags: MessageFlags.Ephemeral
        });
      }

      const result = await db.query(
        `UPDATE cid_tickets
         SET claimed_by = $1
         WHERE channel_id = $2
         AND (claimed_by IS NULL OR claimed_by = $1)
         RETURNING claimed_by`,
        [interaction.user.id, interaction.channelId]
      );

      if (!result.rowCount) {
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

    // UNCLAIM
    if (interaction.commandName === "unclaim") {
      if (
        !isCIDHQ(member) &&
        ticket.claimed_by !== interaction.user.id
      ) {
        return interaction.reply({
          content: "You can only remove your own claim.",
          flags: MessageFlags.Ephemeral
        });
      }

      await db.query(
        `UPDATE cid_tickets
         SET claimed_by = NULL
         WHERE channel_id = $1`,
        [interaction.channelId]
      );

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

    // ASSIGN
    if (interaction.commandName === "assign") {
      if (
        !isCIDHQ(member) &&
        !(ticket.office === "IOD" && isIODLeadership(member))
      ) {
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

      await db.query(
        `UPDATE cid_tickets
         SET assigned_to = $1
         WHERE channel_id = $2`,
        [user.id, interaction.channelId]
      );

      return interaction.reply({
        content:
          `**<:CID_L:1573189205356580915> | Assigned.**\n` +
          `-# cc. <@${user.id}>`,
        embeds: [
          makeEmbed({
            title: "Investigator Assigned",
            description: `Ticket assigned to ${user} by ${interaction.user}.`,
            color: COLORS.SUCCESS
          })
        ],
        allowedMentions: {
          users: [user.id]
        }
      });
    }

    // CLOSE
    if (interaction.commandName === "close") {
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

      await db.query(
        `UPDATE cid_tickets
         SET status = 'closed',
             closed_at = CURRENT_TIMESTAMP
         WHERE channel_id = $1`,
        [interaction.channelId]
      );

      await interaction.channel.setName(
        `closed-${interaction.channel.name}`.slice(0, 100)
      );

      const categories = await getCategories(interaction.guild);

      await interaction.channel.setParent(
        categories["CLOSED TICKETS"].id
      );

      await interaction.channel.permissionOverwrites.edit(
        ticket.opener_id,
        { SendMessages: false }
      );

      return interaction.reply({
        embeds: [
          makeEmbed({
            title: "Ticket Closed",
            description: `Ticket closed by ${interaction.user}.`,
            color: COLORS.CLOSED
          })
        ]
      });
    }

    // RENAME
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
        embeds: [
          makeEmbed({
            title: "Ticket Renamed",
            description: `Ticket renamed to **${name}**.`
          })
        ]
      });
    }

    // ADD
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

    // REMOVE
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

  } catch (error) {
    console.error("Interaction error:", error);

    const response = {
      content: "An error occurred. Please contact CID HQ.",
      flags: MessageFlags.Ephemeral
    };

    if (interaction.isRepliable()) {
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(response).catch(() => {});
      } else {
        await interaction.reply(response).catch(() => {});
      }
    }
  }
});

// ==================================================
// LOGIN
// ==================================================

client.login(process.env.DISCORD_TOKEN);