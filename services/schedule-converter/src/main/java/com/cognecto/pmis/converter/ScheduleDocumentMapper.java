package com.cognecto.pmis.converter;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.mpxj.ActivityCode;
import org.mpxj.ActivityCodeValue;
import org.mpxj.ActivityType;
import org.mpxj.ConstraintType;
import org.mpxj.CustomField;
import org.mpxj.DataType;
import org.mpxj.Duration;
import org.mpxj.FieldType;
import org.mpxj.LocalTimeRange;
import org.mpxj.PercentCompleteType;
import org.mpxj.ProjectCalendar;
import org.mpxj.ProjectCalendarException;
import org.mpxj.ProjectFile;
import org.mpxj.ProjectProperties;
import org.mpxj.Relation;
import org.mpxj.RelationshipLagCalendar;
import org.mpxj.Resource;
import org.mpxj.ResourceAssignment;
import org.mpxj.Task;
import org.mpxj.TaskField;
import org.mpxj.TimeUnit;
import org.mpxj.UserDefinedField;

/**
 * Maps MPXJ's model of a schedule file to ScheduleDocument version 1 (the contract in
 * {@code packages/shared/src/schedule-document.ts}, read its header comment first). A faithful copy with no business
 * rules: no outline roles, locations or BoQ. Fields the file does not supply are left out, collections are always
 * present.
 */
public final class ScheduleDocumentMapper
{
   /** Name and version written to {@code source.converter}. */
   public static final String CONVERTER_NAME = "pmis-schedule-converter";

   public ObjectNode map(ScheduleConverter.ReadSchedule read, String fileName)
   {
      ObjectNode doc = F.objectNode();
      doc.put("version", 1);
      ObjectNode source = doc.putObject("source");
      source.put("format", read.format().key());
      source.put("fileName", text(fileName));
      ProjectProperties first = read.projects().get(0).getProjectProperties();
      putText(source, "application", application(read.format()));
      if (first.getApplicationVersion() != null && read.format() == SourceFormat.MPP)
      {
         source.put("applicationVersion", String.valueOf(first.getApplicationVersion()));
      }
      ObjectNode converter = source.putObject("converter");
      converter.put("name", CONVERTER_NAME);
      converter.put("version", Versions.converter() + " (MPXJ " + Versions.mpxj() + ")");

      ArrayNode projects = doc.putArray("projects");
      ArrayNode warnings = doc.putArray("warnings");
      Set<String> projectIds = new HashSet<>();
      int index = 0;
      for (ProjectFile file : read.projects())
      {
         index++;
         String id = projectId(file, index, projectIds);
         projects.add(new ProjectMapper(file, id, read.format(), warnings).map());
      }
      return doc;
   }

   private static String projectId(ProjectFile file, int index, Set<String> used)
   {
      Integer uniqueID = file.getProjectProperties().getUniqueID();
      String id = uniqueID != null ? uniqueID.toString() : String.valueOf(index);
      while (!used.add(id))
      {
         id = id + "-" + index;
      }
      return id;
   }

   private static String application(SourceFormat format)
   {
      return switch (format)
      {
         case MPP, MSPDI, MPX -> "Microsoft Project";
         case XER, PMXML -> "Primavera P6";
      };
   }

   /** One project of the file. */
   private static final class ProjectMapper
   {
      ProjectMapper(ProjectFile file, String id, SourceFormat format, ArrayNode warnings)
      {
         m_file = file;
         m_id = id;
         m_primavera = format == SourceFormat.XER || format == SourceFormat.PMXML;
         m_warnings = warnings;
      }

      ObjectNode map()
      {
         ProjectProperties properties = m_file.getProjectProperties();
         ObjectNode project = F.objectNode();
         project.put("id", m_id);
         putText(project, "code", m_primavera ? properties.getProjectID() : null);
         project.put("name", text(projectName(properties)));
         putDate(project, "start", properties.getStartDate());
         putDate(project, "finish", properties.getFinishDate());
         putDate(project, "statusDate", properties.getStatusDate());
         String currency = properties.getCurrencyCode();
         if (currency != null && currency.length() == 3)
         {
            project.put("currency", currency.toUpperCase(Locale.ROOT));
         }

         ArrayNode calendars = project.putArray("calendars");
         for (ProjectCalendar calendar : m_file.getCalendars())
         {
            if (calendar.getUniqueID() != null)
            {
               calendars.add(calendar(calendar));
               m_calendarIds.add(calendar.getUniqueID());
            }
         }
         ProjectCalendar defaultCalendar = m_file.getDefaultCalendar();
         if (defaultCalendar != null && m_calendarIds.contains(defaultCalendar.getUniqueID()))
         {
            project.put("defaultCalendarId", defaultCalendar.getUniqueID().toString());
         }

         // Which tasks are activities and which (P6) are WBS nodes.
         List<Task> wbsTasks = new ArrayList<>();
         List<Task> activities = new ArrayList<>();
         for (Task task : m_file.getTasks())
         {
            if (task.getUniqueID() == null || task.getNull())
            {
               continue;
            }
            if (m_primavera)
            {
               if (!isPrimaveraProjectNode(task, properties))
               {
                  (isPrimaveraWbs(task) ? wbsTasks : activities).add(task);
               }
            }
            else if (!isProjectSummaryTask(task))
            {
               activities.add(task);
            }
         }
         activities.forEach(t -> m_activityIds.add(t.getUniqueID()));
         wbsTasks.forEach(t -> m_wbsIds.add(t.getUniqueID()));

         ArrayNode wbs = project.putArray("wbs");
         wbsTasks.forEach(t -> wbs.add(wbsNode(t)));

         ArrayNode activityCodes = project.putArray("activityCodes");
         for (ActivityCode code : m_file.getActivityCodes())
         {
            activityCodes.add(activityCode(code));
         }

         ArrayNode udfDefinitions = project.putArray("udfDefinitions");
         collectUdfs(activities, udfDefinitions);

         ArrayNode activityNodes = project.putArray("activities");
         activities.forEach(t -> activityNodes.add(activity(t)));

         ArrayNode relationships = project.putArray("relationships");
         for (Relation relation : m_file.getRelations())
         {
            ObjectNode node = relationship(relation, properties);
            if (node != null)
            {
               relationships.add(node);
            }
         }

         ArrayNode resources = project.putArray("resources");
         Set<Integer> resourceIds = new HashSet<>();
         for (Resource resource : m_file.getResources())
         {
            if (resource.getUniqueID() == null || resource.getNull() || (resource.getUniqueID() == 0 && resource.getName() == null))
            {
               continue;
            }
            resources.add(resource(resource));
            resourceIds.add(resource.getUniqueID());
         }

         ArrayNode assignments = project.putArray("assignments");
         for (ResourceAssignment assignment : m_file.getResourceAssignments())
         {
            Integer task = assignment.getTaskUniqueID();
            Integer resource = assignment.getResourceUniqueID();
            if (task == null || resource == null || !m_activityIds.contains(task) || !resourceIds.contains(resource))
            {
               continue; // MS Project writes unassigned work against a placeholder resource
            }
            assignments.add(assignment(assignment, task, resource));
         }

         project.set("baselines", baselines(activities, properties));

         for (Exception error : m_file.getIgnoredErrors())
         {
            warn("The file has a part that could not be read and was left out: " + error.getMessage());
         }
         return project;
      }

      private String projectName(ProjectProperties properties)
      {
         String name = m_primavera ? properties.getName() : first(properties.getProjectTitle(), properties.getName());
         if (name == null)
         {
            name = properties.getProjectID();
         }
         return name == null ? "" : name;
      }

      /** MS Project's project summary task (outline level 0) stands for the project itself. */
      private static boolean isProjectSummaryTask(Task task)
      {
         Integer level = task.getOutlineLevel();
         return task.getUniqueID() == 0 && (level == null || level == 0);
      }

      /**
       * XER files carry the project itself as the root WBS element (P6's "project node", coded with the project ID);
       * PMXML files do not. It is the project, not a WBS node, so both formats give the same tree.
       */
      private static boolean isPrimaveraProjectNode(Task task, ProjectProperties properties)
      {
         return isPrimaveraWbs(task) && task.getParentTask() == null && properties.getProjectID() != null && properties.getProjectID().equals(task.getWBS());
      }

      /** MPXJ shows P6 WBS elements as summary tasks with no activity type; activities always have one. */
      private static boolean isPrimaveraWbs(Task task)
      {
         return task.getActivityType() == null && task.getSummary();
      }

      // Calendars ----------------------------------------------------------------------------------------------

      private ObjectNode calendar(ProjectCalendar calendar)
      {
         ObjectNode node = F.objectNode();
         node.put("id", calendar.getUniqueID().toString());
         node.put("name", text(calendar.getName() == null ? "" : calendar.getName()));
         ProjectCalendar parent = calendar.getParent();
         if (parent != null && parent.getUniqueID() != null && m_file.getCalendarByUniqueID(parent.getUniqueID()) == parent)
         {
            node.put("parentId", parent.getUniqueID().toString());
         }
         Integer minutesPerDay = calendar.getMinutesPerDay();
         double hoursPerDay = minutesPerDay == null || minutesPerDay <= 0 ? 8 : Math.min(24, minutesPerDay / 60.0);
         node.put("hoursPerDay", hoursPerDay);
         Integer minutesPerWeek = calendar.getMinutesPerWeek();
         if (minutesPerWeek != null && minutesPerWeek > 0 && minutesPerWeek <= 168 * 60)
         {
            node.put("hoursPerWeek", minutesPerWeek / 60.0);
         }
         Integer daysPerMonth = calendar.getDaysPerMonth();
         if (daysPerMonth != null && daysPerMonth > 0 && daysPerMonth <= 31)
         {
            node.put("daysPerMonth", daysPerMonth);
         }
         ArrayNode week = node.putArray("week");
         for (DayOfWeek day : DayOfWeek.values())
         {
            ObjectNode entry = week.addObject();
            entry.put("day", day.name().toLowerCase(Locale.ROOT));
            entry.set("hours", calendar.isWorkingDay(day) ? hours(calendar.getHours(day)) : F.arrayNode());
         }
         ArrayNode exceptions = node.putArray("exceptions");
         for (ProjectCalendarException exception : resolvedExceptions(calendar))
         {
            ObjectNode entry = exceptions.addObject();
            entry.put("from", exception.getFromDate().toString());
            entry.put("to", exception.getToDate().toString());
            putText(entry, "name", exception.getName());
            entry.put("working", exception.getWorking());
            if (exception.getWorking())
            {
               entry.set("hours", hours(exception));
            }
         }
         return node;
      }

      /** The calendar's own exceptions, then those of its base calendars on days it does not cover itself. */
      private static List<ProjectCalendarException> resolvedExceptions(ProjectCalendar calendar)
      {
         List<ProjectCalendarException> result = new ArrayList<>();
         Set<ProjectCalendar> seen = new HashSet<>();
         for (ProjectCalendar c = calendar; c != null && seen.add(c); c = c.getParent())
         {
            for (ProjectCalendarException exception : c.getExpandedCalendarExceptions())
            {
               if (exception.getFromDate() == null || exception.getToDate() == null)
               {
                  continue;
               }
               boolean covered = result.stream().anyMatch(e -> !e.getFromDate().isAfter(exception.getToDate()) && !exception.getFromDate().isAfter(e.getToDate()));
               if (!covered)
               {
                  result.add(exception);
               }
            }
         }
         result.sort(Comparator.comparing(ProjectCalendarException::getFromDate));
         return result;
      }

      private static ArrayNode hours(List<LocalTimeRange> ranges)
      {
         ArrayNode result = F.arrayNode();
         if (ranges == null)
         {
            return result;
         }
         for (LocalTimeRange range : ranges)
         {
            if (range.getStart() == null || range.getEnd() == null)
            {
               continue;
            }
            ObjectNode entry = result.addObject();
            entry.put("from", clock(range.getStart(), false));
            entry.put("to", clock(range.getEnd(), true));
         }
         return result;
      }

      private static String clock(LocalTime time, boolean end)
      {
         if (end && time.equals(LocalTime.MIDNIGHT))
         {
            return "24:00";
         }
         return String.format(Locale.ROOT, "%02d:%02d", time.getHour(), time.getMinute());
      }

      // WBS and activities -------------------------------------------------------------------------------------

      private ObjectNode wbsNode(Task task)
      {
         ObjectNode node = F.objectNode();
         node.put("id", task.getUniqueID().toString());
         Task parent = task.getParentTask();
         if (parent != null && m_wbsIds.contains(parent.getUniqueID()))
         {
            node.put("parentId", parent.getUniqueID().toString());
         }
         String path = task.getWBS();
         if (path != null && !path.isBlank())
         {
            // MPXJ gives the full path ("TWR-01.SUB.EXC"); the node's own code is what follows its parent's path, or
            // the project ID for a top level node.
            String separator = m_file.getProjectProperties().getWbsCodeSeparator();
            String prefix = parent != null && m_wbsIds.contains(parent.getUniqueID()) ? parent.getWBS() : m_file.getProjectProperties().getProjectID();
            String code = path;
            if (separator != null && !separator.isEmpty() && prefix != null && path.startsWith(prefix + separator) && path.length() > prefix.length() + separator.length())
            {
               code = path.substring(prefix.length() + separator.length());
            }
            node.put("code", text(code));
            node.put("path", text(path));
         }
         node.put("name", text(task.getName() == null ? "" : task.getName()));
         if (task.getSequenceNumber() != null)
         {
            node.put("sequence", task.getSequenceNumber());
         }
         return node;
      }

      private ObjectNode activity(Task task)
      {
         ObjectNode node = F.objectNode();
         node.put("id", task.getUniqueID().toString());
         if (task.getGUID() != null)
         {
            node.put("guid", task.getGUID().toString());
         }
         Task parent = task.getParentTask();
         if (m_primavera)
         {
            putText(node, "activityId", task.getActivityID());
            if (parent != null && m_wbsIds.contains(parent.getUniqueID()))
            {
               node.put("wbsId", parent.getUniqueID().toString());
            }
         }
         else
         {
            if (parent != null && m_activityIds.contains(parent.getUniqueID()))
            {
               node.put("parentId", parent.getUniqueID().toString());
            }
            putText(node, "wbsCode", task.getWBS());
            putText(node, "outlineNumber", task.getOutlineNumber());
            if (task.getOutlineLevel() != null && task.getOutlineLevel() >= 1)
            {
               node.put("outlineLevel", task.getOutlineLevel());
            }
         }
         node.put("name", text(task.getName() == null ? "" : task.getName()));
         node.put("summary", !m_primavera && task.getSummary());
         node.put("milestone", task.getMilestone());
         String type = m_primavera ? activityType(task.getActivityType()) : null;
         putText(node, "type", type);
         ProjectCalendar calendar = task.getCalendar();
         if (calendar != null && m_calendarIds.contains(calendar.getUniqueID()))
         {
            node.put("calendarId", calendar.getUniqueID().toString());
         }
         putDate(node, "start", task.getStart());
         putDate(node, "finish", task.getFinish());
         if (m_primavera)
         {
            if (task.getPlannedStart() != null && !task.getPlannedStart().equals(task.getStart()))
            {
               putDate(node, "plannedStart", task.getPlannedStart());
            }
            if (task.getPlannedFinish() != null && !task.getPlannedFinish().equals(task.getFinish()))
            {
               putDate(node, "plannedFinish", task.getPlannedFinish());
            }
         }
         putDate(node, "actualStart", task.getActualStart());
         putDate(node, "actualFinish", task.getActualFinish());
         Duration original = m_primavera && task.getPlannedDuration() != null ? task.getPlannedDuration() : task.getDuration();
         putHours(node, "durationHours", original, true);
         putHours(node, "remainingDurationHours", task.getRemainingDuration(), true);
         putHours(node, "actualDurationHours", task.getActualDuration(), true);
         putHours(node, "totalFloatHours", task.getTotalSlack(), false);
         putConstraint(node, "constraint", task.getConstraintType(), task.getConstraintDate());
         putConstraint(node, "secondaryConstraint", task.getSecondaryConstraintType(), task.getSecondaryConstraintDate());
         percentComplete(node, task);
         String notes = task.getNotes();
         if (notes != null && !notes.isBlank())
         {
            node.put("notes", notes.length() > 20000 ? notes.substring(0, 20000) : notes);
         }

         Map<ActivityCode, ActivityCodeValue> codes = task.getActivityCodeValues();
         if (codes != null && !codes.isEmpty())
         {
            ArrayNode list = node.putArray("codes");
            codes.entrySet().stream()
               .filter(e -> e.getKey() != null && e.getValue() != null && e.getKey().getUniqueID() != null && e.getValue().getUniqueID() != null)
               .sorted(Comparator.comparing(e -> e.getKey().getUniqueID()))
               .forEach(e -> {
                  ObjectNode code = list.addObject();
                  code.put("typeId", e.getKey().getUniqueID().toString());
                  code.put("valueId", e.getValue().getUniqueID().toString());
               });
         }

         ArrayNode udfs = F.arrayNode();
         for (Map.Entry<String, FieldType> udf : m_taskUdfs.entrySet())
         {
            JsonNode value = udfValue(task.get(udf.getValue()), udf.getValue().getDataType());
            if (value != null)
            {
               ObjectNode entry = udfs.addObject();
               entry.put("udfId", udf.getKey());
               entry.set("value", value);
            }
         }
         if (!udfs.isEmpty())
         {
            node.set("udfs", udfs);
         }
         return node;
      }

      private void percentComplete(ObjectNode node, Task task)
      {
         PercentCompleteType type = m_primavera ? task.getPercentCompleteType() : null;
         Number value = task.getPercentageComplete();
         if (type != null)
         {
            putText(node, "percentCompleteType", switch (type)
            {
               case PHYSICAL -> "physical";
               case UNITS -> "units";
               case DURATION -> "duration";
               default -> null;
            });
            value = switch (type)
            {
               case PHYSICAL -> task.getPhysicalPercentComplete();
               case UNITS -> task.getPercentageWorkComplete();
               default -> task.getPercentageComplete();
            };
         }
         if (value != null)
         {
            node.put("percentComplete", Math.max(0, Math.min(100, value.doubleValue())));
         }
      }

      private static String activityType(ActivityType type)
      {
         if (type == null)
         {
            return null;
         }
         return switch (type)
         {
            case TASK_DEPENDENT -> "task";
            case RESOURCE_DEPENDENT -> "resource_dependent";
            case LEVEL_OF_EFFORT -> "level_of_effort";
            case START_MILESTONE -> "start_milestone";
            case FINISH_MILESTONE -> "finish_milestone";
            case WBS_SUMMARY -> "wbs_summary";
            default -> null;
         };
      }

      private static void putConstraint(ObjectNode node, String key, ConstraintType type, LocalDateTime date)
      {
         if (type == null)
         {
            return;
         }
         ObjectNode constraint = node.putObject(key);
         constraint.put("type", type.name().toLowerCase(Locale.ROOT));
         putDate(constraint, "date", date);
      }

      // Activity codes and UDFs --------------------------------------------------------------------------------

      private static ObjectNode activityCode(ActivityCode code)
      {
         ObjectNode node = F.objectNode();
         node.put("id", code.getUniqueID().toString());
         node.put("name", text(code.getName() == null ? "" : code.getName()));
         if (code.getScope() != null)
         {
            node.put("scope", switch (code.getScope())
            {
               case GLOBAL -> "global";
               case EPS -> "enterprise";
               case PROJECT -> "project";
            });
         }
         ArrayNode values = node.putArray("values");
         for (ActivityCodeValue value : code.getValues())
         {
            if (value.getUniqueID() == null)
            {
               continue;
            }
            ObjectNode entry = values.addObject();
            entry.put("id", value.getUniqueID().toString());
            if (value.getParentValue() != null && value.getParentValue().getUniqueID() != null)
            {
               entry.put("parentId", value.getParentValue().getUniqueID().toString());
            }
            entry.put("code", text(value.getName() == null ? "" : value.getName()));
            putText(entry, "description", value.getDescription());
            if (value.getSequenceNumber() != null)
            {
               entry.put("sequence", value.getSequenceNumber());
            }
         }
         return node;
      }

      /**
       * UDF definitions: P6 user defined fields on activities, and MS Project custom fields that the file uses or
       * names (by alias, else by field name). Ids are P6 UDF type ids, or MS Project field names such as "TEXT1".
       */
      private void collectUdfs(List<Task> activities, ArrayNode definitions)
      {
         Map<String, FieldType> candidates = new LinkedHashMap<>();
         Map<String, String> names = new HashMap<>();
         if (m_primavera)
         {
            for (UserDefinedField field : m_file.getUserDefinedFields().getTaskFields())
            {
               String id = field.getUniqueID().toString();
               candidates.put(id, field);
               names.put(id, field.getName());
            }
         }
         else
         {
            Set<FieldType> populated = m_file.getPopulatedFields();
            for (FieldType field : populated)
            {
               if (field instanceof TaskField taskField && MS_PROJECT_CUSTOM_FIELD.matcher(taskField.name()).matches())
               {
                  candidates.put(taskField.name(), taskField);
               }
            }
            for (CustomField custom : m_file.getCustomFields())
            {
               if (custom.getFieldType() instanceof TaskField taskField && custom.getAlias() != null && MS_PROJECT_CUSTOM_FIELD.matcher(taskField.name()).matches())
               {
                  candidates.putIfAbsent(taskField.name(), taskField);
                  names.put(taskField.name(), custom.getAlias());
               }
            }
            for (UserDefinedField field : m_file.getUserDefinedFields().getTaskFields())
            {
               String id = "UDF" + field.getUniqueID();
               candidates.put(id, field);
               names.put(id, field.getName());
            }
         }

         for (Map.Entry<String, FieldType> candidate : candidates.entrySet())
         {
            FieldType field = candidate.getValue();
            String dataType = udfType(field.getDataType());
            if (dataType == null)
            {
               continue;
            }
            boolean named = names.containsKey(candidate.getKey()) && !m_primavera;
            boolean used = activities.stream().anyMatch(t -> udfValue(t.get(field), field.getDataType()) != null);
            if (!used && !named && !m_primavera)
            {
               continue;
            }
            ObjectNode definition = definitions.addObject();
            definition.put("id", candidate.getKey());
            definition.put("subject", "activity");
            String name = names.get(candidate.getKey());
            definition.put("name", text(name != null ? name : field.getName()));
            definition.put("dataType", dataType);
            m_taskUdfs.put(candidate.getKey(), field);
         }
      }

      private static String udfType(DataType type)
      {
         if (type == null)
         {
            return null;
         }
         return switch (type)
         {
            case STRING, NOTES, CUSTOM, GUID, CHAR -> "text";
            case NUMERIC, PERCENTAGE, UNITS, SHORT, RATE -> "number";
            case INTEGER -> "integer";
            case CURRENCY -> "cost";
            case DATE -> "date";
            case BOOLEAN -> "flag";
            case DURATION, WORK, DELAY -> "duration";
            default -> null;
         };
      }

      /** A UDF value as the contract writes it; null when the field is empty. */
      private JsonNode udfValue(Object value, DataType type)
      {
         if (value == null)
         {
            return null;
         }
         String kind = udfType(type);
         if (kind == null)
         {
            return null;
         }
         switch (kind)
         {
            case "text":
            {
               String s = value.toString();
               return s.isEmpty() ? null : F.textNode(text(s));
            }
            case "number":
            case "integer":
            {
               if (!(value instanceof Number number) || !Double.isFinite(number.doubleValue()))
               {
                  return null;
               }
               if (!m_primavera && number.doubleValue() == 0)
               {
                  return null; // MS Project shows unused number fields as 0
               }
               return kind.equals("integer") ? F.numberNode(number.longValue()) : F.numberNode(number.doubleValue());
            }
            case "cost":
            {
               if (!(value instanceof Number number) || !Double.isFinite(number.doubleValue()))
               {
                  return null;
               }
               if (!m_primavera && number.doubleValue() == 0)
               {
                  return null;
               }
               return F.textNode(decimal(number));
            }
            case "date":
            {
               if (value instanceof LocalDateTime date)
               {
                  return F.textNode(DATE_TIME.format(date));
               }
               if (value instanceof LocalDate date)
               {
                  return F.textNode(date.toString());
               }
               return null;
            }
            case "flag":
            {
               if (!(value instanceof Boolean flag))
               {
                  return null;
               }
               if (!m_primavera && !flag)
               {
                  return null; // MS Project flags default to No
               }
               return F.booleanNode(flag);
            }
            case "duration":
            {
               if (!(value instanceof Duration duration))
               {
                  return null;
               }
               Double hours = hours(duration);
               if (hours == null || (!m_primavera && hours == 0))
               {
                  return null;
               }
               return F.numberNode(hours);
            }
            default:
               return null;
         }
      }

      // Relationships ------------------------------------------------------------------------------------------

      private ObjectNode relationship(Relation relation, ProjectProperties properties)
      {
         Task predecessor = relation.getPredecessorTask();
         Task successor = relation.getSuccessorTask();
         if (predecessor == null || successor == null)
         {
            return null;
         }
         if (!m_activityIds.contains(predecessor.getUniqueID()) || !m_activityIds.contains(successor.getUniqueID()))
         {
            warn("A link from " + describe(predecessor) + " to " + describe(successor) + " points outside this project's activities and was left out.");
            return null;
         }
         ObjectNode node = F.objectNode();
         node.put("predecessorId", predecessor.getUniqueID().toString());
         node.put("successorId", successor.getUniqueID().toString());
         node.put("type", switch (relation.getType() == null ? org.mpxj.RelationType.FINISH_START : relation.getType())
         {
            case FINISH_START -> "FS";
            case START_START -> "SS";
            case FINISH_FINISH -> "FF";
            case START_FINISH -> "SF";
         });
         Duration lag = relation.getLag();
         double lagHours = 0;
         String lagCalendar = null;
         if (lag != null && lag.getDuration() != 0)
         {
            if (lag.getUnits() == TimeUnit.PERCENT || lag.getUnits() == TimeUnit.ELAPSED_PERCENT)
            {
               Double base = hours(predecessor.getDuration());
               lagHours = base == null ? 0 : base * lag.getDuration() / 100.0;
            }
            else
            {
               Double hours = hours(lag);
               lagHours = hours == null ? 0 : hours;
            }
            if (isElapsed(lag.getUnits()))
            {
               lagCalendar = "elapsed";
            }
         }
         node.put("lagHours", round(lagHours));
         if (lagCalendar == null && m_primavera)
         {
            RelationshipLagCalendar calendar = properties.getRelationshipLagCalendar();
            if (calendar != null)
            {
               lagCalendar = switch (calendar)
               {
                  case PREDECESSOR -> "predecessor";
                  case SUCCESSOR -> "successor";
                  case PROJECT_DEFAULT -> "project";
                  case TWENTY_FOUR_HOUR -> "elapsed";
               };
            }
         }
         putText(node, "lagCalendar", lagCalendar);
         return node;
      }

      private static String describe(Task task)
      {
         String id = task.getActivityID();
         return "\"" + (id != null ? id : task.getName() != null ? task.getName() : "task " + task.getUniqueID()) + "\"";
      }

      private static boolean isElapsed(TimeUnit unit)
      {
         return switch (unit)
         {
            case ELAPSED_MINUTES, ELAPSED_HOURS, ELAPSED_DAYS, ELAPSED_WEEKS, ELAPSED_MONTHS, ELAPSED_YEARS, ELAPSED_PERCENT -> true;
            default -> false;
         };
      }

      // Resources, assignments, baselines ----------------------------------------------------------------------

      private ObjectNode resource(Resource resource)
      {
         ObjectNode node = F.objectNode();
         node.put("id", resource.getUniqueID().toString());
         putText(node, "code", resource.getResourceID());
         node.put("name", text(resource.getName() == null ? "" : resource.getName()));
         if (resource.getType() != null)
         {
            node.put("type", switch (resource.getType())
            {
               case WORK -> "labor";
               case NON_LABOR -> "equipment";
               case MATERIAL -> "material";
               case COST -> "cost";
            });
         }
         String unit = resource.getUnitOfMeasure() != null ? first(resource.getUnitOfMeasure().getAbbreviation(), resource.getUnitOfMeasure().getName()) : resource.getMaterialLabel();
         putText(node, "unit", unit);
         ProjectCalendar calendar = resource.getCalendar();
         if (calendar != null && m_calendarIds.contains(calendar.getUniqueID()))
         {
            node.put("calendarId", calendar.getUniqueID().toString());
         }
         return node;
      }

      private ObjectNode assignment(ResourceAssignment assignment, Integer task, Integer resource)
      {
         ObjectNode node = F.objectNode();
         if (assignment.getUniqueID() != null)
         {
            node.put("id", assignment.getUniqueID().toString());
         }
         node.put("activityId", task.toString());
         node.put("resourceId", resource.toString());
         putUnits(node, "plannedUnits", assignment.getWork());
         putUnits(node, "actualUnits", assignment.getActualWork());
         putUnits(node, "remainingUnits", assignment.getRemainingWork());
         putMoney(node, "plannedCost", assignment.getCost());
         putMoney(node, "actualCost", assignment.getActualCost());
         return node;
      }

      private ArrayNode baselines(List<Task> activities, ProjectProperties properties)
      {
         ArrayNode result = F.arrayNode();
         for (int index = 0; index <= 10; index++)
         {
            ArrayNode entries = F.arrayNode();
            for (Task task : activities)
            {
               LocalDateTime start = index == 0 ? task.getBaselineStart() : task.getBaselineStart(index);
               LocalDateTime finish = index == 0 ? task.getBaselineFinish() : task.getBaselineFinish(index);
               Duration duration = index == 0 ? task.getBaselineDuration() : task.getBaselineDuration(index);
               Number cost = index == 0 ? task.getBaselineCost() : task.getBaselineCost(index);
               if (start == null && finish == null && duration == null)
               {
                  continue;
               }
               ObjectNode entry = entries.addObject();
               entry.put("activityId", task.getUniqueID().toString());
               putDate(entry, "start", start);
               putDate(entry, "finish", finish);
               putHours(entry, "durationHours", duration, true);
               if (cost != null && cost.doubleValue() != 0)
               {
                  putMoney(entry, "cost", cost);
               }
            }
            if (entries.isEmpty())
            {
               continue;
            }
            ObjectNode baseline = result.addObject();
            baseline.put("index", index);
            if (index > 0)
            {
               baseline.put("name", "Baseline " + index);
            }
            putDate(baseline, "savedAt", index == 0 ? properties.getBaselineDate() : properties.getBaselineDate(index));
            baseline.set("activities", entries);
         }
         return result;
      }

      // Helpers ------------------------------------------------------------------------------------------------

      private Double hours(Duration duration)
      {
         if (duration == null || duration.getUnits() == null)
         {
            return null;
         }
         TimeUnit units = duration.getUnits();
         if (units == TimeUnit.PERCENT || units == TimeUnit.ELAPSED_PERCENT)
         {
            return null;
         }
         double value = Duration.convertUnits(duration.getDuration(), units, TimeUnit.HOURS, m_file.getProjectProperties()).getDuration();
         return Double.isFinite(value) ? round(value) : null;
      }

      private void putHours(ObjectNode node, String key, Duration duration, boolean nonNegative)
      {
         Double hours = hours(duration);
         if (hours != null)
         {
            node.put(key, nonNegative ? Math.max(0, hours) : hours);
         }
      }

      private void putUnits(ObjectNode node, String key, Duration work)
      {
         if (work == null)
         {
            return;
         }
         Double hours = isTimeUnit(work.getUnits()) ? hours(work) : Double.valueOf(work.getDuration());
         if (hours != null && Double.isFinite(hours))
         {
            node.put(key, decimal(hours));
         }
      }

      private static boolean isTimeUnit(TimeUnit unit)
      {
         return unit != null && unit != TimeUnit.PERCENT && unit != TimeUnit.ELAPSED_PERCENT;
      }

      private static void putMoney(ObjectNode node, String key, Number value)
      {
         if (value != null && Double.isFinite(value.doubleValue()))
         {
            node.put(key, decimal(value));
         }
      }

      private void warn(String message)
      {
         ObjectNode warning = m_warnings.addObject();
         warning.put("message", text(message));
         warning.put("projectId", m_id);
      }

      private final ProjectFile m_file;
      private final String m_id;
      private final boolean m_primavera;
      private final ArrayNode m_warnings;
      private final Set<Integer> m_calendarIds = new HashSet<>();
      private final Set<Integer> m_activityIds = new HashSet<>();
      private final Set<Integer> m_wbsIds = new HashSet<>();
      private final Map<String, FieldType> m_taskUdfs = new LinkedHashMap<>();
   }

   // Shared helpers ---------------------------------------------------------------------------------------------

   private static void putDate(ObjectNode node, String key, LocalDateTime value)
   {
      if (value != null)
      {
         node.put(key, DATE_TIME.format(value));
      }
   }

   private static void putText(ObjectNode node, String key, String value)
   {
      if (value != null && !value.isBlank())
      {
         node.put(key, text(value));
      }
   }

   /** Text as the contract allows it: at most 2000 characters, empty when the file has none. */
   private static String text(String value)
   {
      if (value == null)
      {
         return "";
      }
      String trimmed = value.strip();
      return trimmed.length() > 2000 ? trimmed.substring(0, 2000) : trimmed;
   }

   private static String first(String a, String b)
   {
      return a != null && !a.isBlank() ? a : b != null && !b.isBlank() ? b : null;
   }

   /** A plain decimal string ("1250.5"), never exponent notation. */
   static String decimal(Number value)
   {
      BigDecimal decimal = value instanceof BigDecimal big ? big : new BigDecimal(value.toString());
      decimal = decimal.stripTrailingZeros();
      if (decimal.scale() < 0)
      {
         decimal = decimal.setScale(0);
      }
      String s = decimal.toPlainString();
      return s.equals("-0") ? "0" : s;
   }

   /** Rounds hours to the minute's precision of six decimals, so 1/3 of a day prints sensibly. */
   private static double round(double hours)
   {
      double r = Math.round(hours * 1_000_000d) / 1_000_000d;
      return r == 0 ? 0 : r; // no negative zero
   }

   private static final JsonNodeFactory F = JsonNodeFactory.instance;
   private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss");
   private static final Pattern MS_PROJECT_CUSTOM_FIELD = Pattern.compile("^(TEXT|NUMBER|DATE|FLAG|COST|DURATION|START|FINISH|OUTLINE_CODE)\\d+$|^ENTERPRISE_.*");
}
