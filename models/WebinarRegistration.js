import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/** Sign-ups for the free webinar ("Talent or Training?"). */
const WebinarRegistration = sequelize.define(
  "WebinarRegistration",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    webinar: { type: DataTypes.STRING, allowNull: false, defaultValue: "talent-or-training" },
    name: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false },
    whatsapp: { type: DataTypes.STRING, allowNull: false },
    role: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    lastUpdateAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "webinar_registrations",
    timestamps: true,
    indexes: [{ unique: true, fields: ["webinar", "email"] }],
  },
);

export default WebinarRegistration;
