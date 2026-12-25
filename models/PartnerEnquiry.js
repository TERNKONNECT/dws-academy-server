import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/** Enquiries from the "Partner with us" page (government, NGOs, companies, sponsors). */
const PartnerEnquiry = sequelize.define(
  "PartnerEnquiry",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    organisation: { type: DataTypes.STRING, allowNull: false },
    orgType: { type: DataTypes.STRING, allowNull: false },
    contactName: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false },
    phone: { type: DataTypes.STRING, allowNull: false },
    learners: { type: DataTypes.STRING, allowNull: false },
    goals: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.STRING, allowNull: false, defaultValue: "new" }, // new | contacted | closed
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
  },
  { tableName: "partner_enquiries", timestamps: true },
);

export default PartnerEnquiry;
