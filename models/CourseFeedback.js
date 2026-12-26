import { DataTypes } from "sequelize";
import sequelize from "../config/db.js";

/**
 * What a learner thought of a course, given when they finish it. The free
 * Eventpreneur class asks for it before the certificate (Esther, 22 December 2026).
 */
const CourseFeedback = sequelize.define(
  "CourseFeedback",
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    userId: { type: DataTypes.UUID, allowNull: false },
    courseId: { type: DataTypes.UUID, allowNull: false },
    rating: { type: DataTypes.INTEGER, allowNull: false },
    mostUseful: { type: DataTypes.TEXT, allowNull: false },
    improve: { type: DataTypes.TEXT, allowNull: false },
    recommend: { type: DataTypes.TEXT, allowNull: false },
    /** "yes", "maybe" or "not_yet": ready to continue with the other courses? */
    readyForMore: { type: DataTypes.STRING, allowNull: false },
    comments: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    // Shown on the course page (rating, "most useful" answer, first name and initial) unless the team hides it.
    hidden: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    tableName: "course_feedback",
    timestamps: true,
    indexes: [{ unique: true, fields: ["userId", "courseId"] }],
  },
);

export default CourseFeedback;
