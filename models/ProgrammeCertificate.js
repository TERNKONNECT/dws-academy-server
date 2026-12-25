import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";
import User from "./User.js";
import Programme from "./Programme.js";

/** The whole-programme certificate, issued once every programme module is finished. */
const ProgrammeCertificate = sequelize.define(
  "ProgrammeCertificate",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    certificateId: { type: DataTypes.STRING, allowNull: false, unique: true },
    userId: { type: DataTypes.UUID, allowNull: false, references: { model: "users", key: "id" } },
    programmeId: { type: DataTypes.UUID, allowNull: false, references: { model: "programmes", key: "id" } },
    studentName: { type: DataTypes.STRING, allowNull: false },
    programmeName: { type: DataTypes.STRING, allowNull: false },
    issuedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    tableName: "programme_certificates",
    timestamps: true,
    indexes: [{ unique: true, fields: ["userId", "programmeId"] }],
  },
);

User.hasMany(ProgrammeCertificate, { foreignKey: "userId", onDelete: "CASCADE" });
ProgrammeCertificate.belongsTo(User, { foreignKey: "userId" });
Programme.hasMany(ProgrammeCertificate, { foreignKey: "programmeId", onDelete: "CASCADE" });
ProgrammeCertificate.belongsTo(Programme, { foreignKey: "programmeId" });

export default ProgrammeCertificate;
