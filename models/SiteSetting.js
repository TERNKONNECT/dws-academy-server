import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/** Small key/value settings the team changes in the admin (e.g. the live-session booking link). */
const SiteSetting = sequelize.define(
  "SiteSetting",
  {
    key: { type: DataTypes.STRING, primaryKey: true },
    value: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
  },
  { tableName: "site_settings", timestamps: true },
);

export async function getSetting(key, fallback = "") {
  const row = await SiteSetting.findByPk(key);
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  await SiteSetting.upsert({ key, value: String(value ?? "") });
}

export default SiteSetting;
