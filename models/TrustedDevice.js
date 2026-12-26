import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";
import User from "./User.js";

/**
 * A phone or computer a person has confirmed with an emailed code (Esther,
 * 26 December 2026): logging in from a known device needs only the password; a new
 * device needs a 6-digit code by email once. The website keeps a random device id in
 * the browser; only its hash is stored here.
 */
const TrustedDevice = sequelize.define(
  "TrustedDevice",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    userId: { type: DataTypes.UUID, allowNull: false },
    deviceHash: { type: DataTypes.STRING(64), allowNull: false },
    label: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    lastUsedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    tableName: "trusted_devices",
    timestamps: true,
    indexes: [{ unique: true, fields: ["userId", "deviceHash"] }],
  },
);

User.hasMany(TrustedDevice, { foreignKey: "userId", onDelete: "CASCADE" });
TrustedDevice.belongsTo(User, { foreignKey: "userId" });

export default TrustedDevice;
