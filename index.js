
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
  MessageFlags
} = require("discord.js");

const { Pool } = require("pg");

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("railway")
    ? { rejectUnauthorized: false }
    : undefined
});

// CONFIRMED USAR ROLE IDS
const R = {
  CID_HQ: "1573195462079418498",
  OCI_HICOM: "1582053114930925699",

  IOD_DC: "1582111043893854320",
  IOD_STAFF: "1582116603078778940",

  PRD_ONE: "1582111697039130705",
  PRD_TWO: "1582117001076150373"
};

// Ticket categories are created automatically.
const CATEGORY_NAMES = [
  "IOD TICKETS",
  "PRD TICKETS",
  "OSI TICKETS",
  "OOS TICKETS",
  "CID HQ TICKETS",
  "CLOSED TICKETS"
];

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

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether CID Bot is operational."),

  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Post the CID ticket panel."),

  new SlashCommandBuilder()
    .setName("claim")
    .setDescription("Claim an available ticket."),

  new SlashCommandBuilder()
    .setName("assign")
    .setDescription("Assign an investigator to an IOD ticket.")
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
    .setDescription("Add a member to the current ticket.")
    .addUserOption(option =>
      option.setName("user")
        .setDescription("Member to add.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a member from the current ticket.")
    .addUserOption(option =>
      option.setName("user")
        .setDescription("Member to remove.")
        .setRequired(true)
    )
].map(command => command.toJSON());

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
      status TEXT DEFAULT 'open',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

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

function memberHasRole(member, roleId) {
  return member.roles.cache.has(roleId);
}

function isCIDHQ(member) {
  return memberHasRole(member, R.CID_HQ);
}

function isIODLeadership(member) {
  return (
    memberHasRole(member, R.IOD_DC) ||
    memberHasRole(member, R.IOD_STAFF)
  );
}

function isPRDStaff(member) {
  return (
    memberHasRole(member, R.PRD_ONE) ||
    memberHasRole(member, R.PRD_TWO)
  );
}

function canManageTicket(member, ticket) {
  if (isCIDHQ(member)) return true;

  if (ticket.office === "IOD") {
    return isIODLeadership(member) ||
      member.id === ticket.assigned_to;
  }

  if (ticket.office === "PRD") {
    return isPRDStaff(member);
  }

  return false;
}

function getOfficeRoles(office) {
  if (office === "IOD") {
    return [R.IOD_DC, R.IOD_STAFF, R.OCI_HICOM];
  }

  if (office === "PRD") {
    return [R.PRD_ONE, R.PRD_TWO, R.OCI_HICOM];
  }

  // OSI/OOS role IDs have not yet been supplied.
  return [];
}

async function getTicket(channelId) {
  const result = await db.query(
    "SELECT * FROM cid_tickets WHERE channel_id = $1",
    [channelId]
  );

  return result.rows[0];
}

async function createTicket(interaction, typeKey) {
  const type = TICKET_TYPES[typeKey];
  const guild = interaction.guild;

  const categories = await getCategories(guild);
  const category = categories[`${type.office} TICKETS`];

  const existing = await db.query(
    `SELECT id FROM cid_tickets
     WHERE opener_id = $1 AND status = 'open'`,
    [interaction.user.id]
  );

  if (existing.rows.length >= 2) {
    return interaction.reply({
      content: "You already have two active tickets. Please wait for one to be resolved.",
      flags: MessageFlags.Ephemeral
    });
  }

  const ticketIdResult = await db.query(
    "SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM cid_tickets"
  );

  const ticketNumber = String(ticketIdResult.rows[0].next_id)
    .padStart(4, "0");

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
    }
  ];

  for (const roleId of getOfficeRoles(type.office)) {
    overwrites.push({
      id: roleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory
      ]
    });
  }

  // CID HQ can access every ticket.
  overwrites.push({
    id: R.CID_HQ,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory
    ]
  });

  const channel = await guild.channels.create({
    name: `ticket-${ticketNumber}`,
    type: ChannelType.GuildText,
    parent: category.id,
    permissionOverwrites: overwrites
  });

  await db.query(
    `INSERT INTO cid_tickets
     (channel_id, opener_id, office, ticket_type)
     VALUES ($1, $2, $3, $4)`,
    [channel.id, interaction.user.id, type.office, type.label]
  );

  let ping = `<@&${R.CID_HQ}>`;

  if (type.office === "IOD") {
    ping += ` <@&${R.IOD_STAFF}>`;
  }

  if (type.office === "PRD") {
    ping += ` <@&${R.PRD_ONE}> <@&${R.PRD_TWO}>`;
  }

  if (type.office === "IOD" || type.office === "PRD") {
    ping += ` <@&${R.OCI_HICOM}>`;
  }

  await channel.send({
    content: `${ping}\n\n**CID TICKET #${ticketNumber}**\n**Type:** ${type.label}\n**Office:** ${type.office}\n**Opened by:** ${interaction.user}\n\nPlease provide the relevant information and evidence. An allegation does not establish guilt.`,
    allowedMentions: {
      users: [interaction.user.id],
      roles: getOfficeRoles(type.office).concat([R.CID_HQ])
    }
  });

  return interaction.reply({
    content: `Your ticket has been opened: ${channel}`,
    flags: MessageFlags.Ephemeral
  });
}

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
    console.log("CID categories checked/created.");
    console.log("CID commands registered.");
  } catch (error) {
    console.error("Startup error:", error);
  }
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const member = interaction.member;

      if (interaction.commandName === "ping") {
        return interaction.reply({
          content: "CID Bot is operational. 🕵️",
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.commandName === "panel") {
        if (!isCIDHQ(member)) {
          return interaction.reply({
            content: "Only CID HQ can post the ticket panel.",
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

        const row = new ActionRowBuilder().addComponents(menu);

        return interaction.reply({
          content:
            "**UNITED STATES ARMY | CRIMINAL INVESTIGATION DIVISION**\n\nWelcome to CID's official ticket system. Select the appropriate option below to submit a report or request.\n\nPlease provide accurate information and supporting evidence. All submissions are handled confidentially.",
          components: [row]
        });
      }

      const ticket = await getTicket(interaction.channelId);

      if (!ticket || ticket.status !== "open") {
        return interaction.reply({
          content: "This command can only be used in an open CID ticket.",
          flags: MessageFlags.Ephemeral
        });
      }

      if (interaction.commandName === "claim") {
        if (!canManageTicket(member, ticket)) {
          return interaction.reply({
            content: "You are not authorized to claim this ticket.",
            flags: MessageFlags.Ephemeral
          });
        }

        if (ticket.claimed_by) {
          return interaction.reply({
            content: "This ticket has already been claimed.",
            flags: MessageFlags.Ephemeral
          });
        }

        await db.query(
          "UPDATE cid_tickets SET claimed_by = $1 WHERE channel_id = $2",
          [interaction.user.id, interaction.channelId]
        );

        return interaction.reply(`Ticket claimed by ${interaction.user}.`);
      }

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
          ticket.office === "IOD" &&
          !target.roles.cache.has(R.IOD_STAFF) &&
          !target.roles.cache.has(R.IOD_DC)
        ) {
          return interaction.reply({
            content: "The selected user must be an authorized IOD staff member.",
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
          "UPDATE cid_tickets SET assigned_to = $1 WHERE channel_id = $2",
          [user.id, interaction.channelId]
        );

        return interaction.reply(`Ticket assigned to ${user}.`);
      }

      if (interaction.commandName === "close") {
        if (!canManageTicket(member, ticket)) {
          return interaction.reply({
            content: "You are not authorized to close this ticket.",
            flags: MessageFlags.Ephemeral
          });
        }

        await db.query(
          "UPDATE cid_tickets SET status = 'closed' WHERE channel_id = $1",
          [interaction.channelId]
        );

        await interaction.channel.setName(
          `closed-${interaction.channel.name}`
        );

        await interaction.channel.setParent(
          (await getCategories(interaction.guild))["CLOSED TICKETS"].id
        );

        await interaction.channel.permissionOverwrites.edit(
          ticket.opener_id,
          { SendMessages: false }
        );

        return interaction.reply("This CID ticket has been closed.");
      }

      if (interaction.commandName === "rename") {
        if (!canManageTicket(member, ticket)) {
          return interaction.reply({
            content: "You are not authorized to rename this ticket.",
            flags: MessageFlags.Ephemeral
          });
        }

        const name = interaction.options.getString("name")
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .slice(0, 90);

        await interaction.channel.setName(name);
        return interaction.reply(`Ticket renamed to **${name}**.`);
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
          SendMessages: true,
          ReadMessageHistory: true
        });

        return interaction.reply(`${user} has been added to this ticket.`);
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

        await interaction.channel.permissionOverwrites.delete(user.id);
        return interaction.reply(`${user} has been removed from this ticket.`);
      }
    }

    if (interaction.isStringSelectMenu() &&
        interaction.customId === "cid_ticket_create") {
      const typeKey = interaction.values[0];

      if (!TICKET_TYPES[typeKey]) {
        return interaction.reply({
          content: "Invalid ticket type.",
          flags: MessageFlags.Ephemeral
        });
      }

      return createTicket(interaction, typeKey);
    }
  } catch (error) {
    console.error("Interaction error:", error);

    const response = {
      content: "Something went wrong while processing that request. Please contact CID HQ.",
      flags: MessageFlags.Ephemeral
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => {});
    } else {
      await interaction.reply(response).catch(() => {});
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
