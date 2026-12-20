import type { CourseSummary } from "../types/courseAdmin";
import { buttonStyle, dangerButtonStyle } from "../styles/uiStyles";
import { buildStatusBadgeStyle, formatValue, emptyCourseListMessage } from "./courseAdminLogic";
import MasterDataTable, { type MasterColumn } from "../components/common/MasterDataTable";

type Props = {
  visibleCourses: CourseSummary[];
  searchText: string;
  onlyActiveCourses: boolean;
  hidden?: boolean;
  handleToggleActive: (course: CourseSummary) => void | Promise<void>;
  navigateToEditCourse: (courseId: number) => void;
  navigateToAddTee: (courseId: number) => void;
};

export default function CourseAdminList({
  visibleCourses, searchText, onlyActiveCourses, hidden, handleToggleActive,
  navigateToEditCourse, navigateToAddTee,
}: Props) {
  const columns: MasterColumn<CourseSummary>[] = [
    { key: "name", label: "Course", className: "gem-master-name", value: course => course.courseName, render: course => <strong>{course.courseName}</strong> },
    { key: "location", label: "Location", value: course => course.location, render: course => formatValue(course.location) },
    { key: "tees", label: "Tees", className: "gem-master-number", value: course => course.teeCount, render: course => course.teeCount },
    { key: "legacy", label: "Course #", className: "gem-master-number", value: course => course.legacyCourseNumber, render: course => formatValue(course.legacyCourseNumber) },
    { key: "id", label: "ID", className: "gem-master-number", value: course => course.courseId, render: course => course.courseId },
    { key: "status", label: "Status", value: course => course.active ? "Active" : "Inactive", render: course => <span style={buildStatusBadgeStyle(course.active)}>{course.active ? "Active" : "Inactive"}</span> },
    { key: "actions", label: "Actions", className: "gem-actions-column", render: course => <div className="gem-master-actions">
      <button type="button" style={buttonStyle} onClick={() => navigateToEditCourse(course.courseId)}>Edit</button>
      <button type="button" style={buttonStyle} onClick={() => navigateToAddTee(course.courseId)}>Add Tee</button>
      <button type="button" style={course.active ? dangerButtonStyle : buttonStyle} onClick={() => void handleToggleActive(course)}>{course.active ? "Deactivate" : "Activate"}</button>
    </div> },
  ];
  return <MasterDataTable rows={visibleCourses} columns={columns} label="Courses" rowKey={course => course.courseId}
    defaultSort="name" hidden={hidden} emptyMessage={emptyCourseListMessage(searchText, onlyActiveCourses)} />;
}
