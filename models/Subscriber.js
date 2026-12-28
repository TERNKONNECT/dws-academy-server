import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

const Subscriber = sequelize.define(
  "Subscriber",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    email: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },
    name: { type: DataTypes.STRING, allowNull: false, defaultValue: "" },
    // Where they signed up: "newsletter" or "finder" ("Which course is right for me?").
    source: { type: DataTypes.STRING, allowNull: false, defaultValue: "newsletter" },
  },
  { tableName: "newsletter_subscribers", timestamps: true },
);

export default Subscriber;
