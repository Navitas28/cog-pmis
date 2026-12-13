package com.cognecto.pmis.converter;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import org.mpxj.ActivityCode;
import org.mpxj.ActivityCodeScope;
import org.mpxj.ActivityCodeValue;
import org.mpxj.ActivityType;
import org.mpxj.ConstraintType;
import org.mpxj.DataType;
import org.mpxj.Duration;
import org.mpxj.FieldTypeClass;
import org.mpxj.LocalTimeRange;
import org.mpxj.PercentCompleteType;
import org.mpxj.ProjectCalendar;
import org.mpxj.ProjectCalendarHours;
import org.mpxj.ProjectFile;
import org.mpxj.ProjectProperties;
import org.mpxj.Relation;
import org.mpxj.RelationType;
import org.mpxj.RelationshipLagCalendar;
import org.mpxj.Task;
import org.mpxj.TimeUnit;
import org.mpxj.UserDefinedField;
import org.mpxj.cpm.CpmException;
import org.mpxj.cpm.PrimaveraScheduler;
import org.mpxj.primavera.PrimaveraPMFileWriter;
import org.mpxj.primavera.PrimaveraXERFileWriter;

/**
 * Builds Primavera P6 schedules with what the converter must keep (Activity IDs, activity codes, UDFs, SS and FF lags,
 * a six-day calendar with a holiday) and writes them with MPXJ's own P6 writers, whose XER and PMXML files P6 imports.
 * The public P6 files in MPXJ's {@code junit/data} have no activity codes, UDFs or lags, so the committed
 * {@code p6/p6-sample.xer} and {@code p6/p6-sample.pmxml} come from {@link #sample()} (regenerate them with
 * {@link #main}); the performance test builds a large XER with {@link #large(int)} at run time.
 */
final class P6Samples
{
   private P6Samples()
   {
   }

   /** Regenerates the committed sample files: run from the service directory. */
   public static void main(String[] args) throws IOException
   {
      Path dir = Paths.get(args.length > 0 ? args[0] : "src/test/resources/p6");
      Files.createDirectories(dir);
      Files.write(dir.resolve("p6-sample.xer"), xer(sample()));
      Files.write(dir.resolve("p6-sample.pmxml"), pmxml(sample()));
   }

   static byte[] xer(ProjectFile project)
   {
      try
      {
         ByteArrayOutputStream out = new ByteArrayOutputStream();
         new PrimaveraXERFileWriter().write(project, out);
         return out.toByteArray();
      }
      catch (IOException ex)
      {
         throw new UncheckedIOException(ex);
      }
   }

   static byte[] pmxml(ProjectFile project)
   {
      try
      {
         ByteArrayOutputStream out = new ByteArrayOutputStream();
         new PrimaveraPMFileWriter().write(project, out);
         return out.toByteArray();
      }
      catch (IOException ex)
      {
         throw new UncheckedIOException(ex);
      }
   }

   /**
    * A small residential tower: WBS Substructure (Excavation, Foundations) and Superstructure, eleven activities with
    * Activity IDs A1000 to A1100, activity codes "Tower" and "Floor", UDFs "BoQ Item" (text) and "Planned Quantity"
    * (number), an SS link with a 2 day lag, an FF link with a 1 day lag, a milestone, and a Monday to Saturday calendar
    * with Republic Day as a holiday.
    */
   static ProjectFile sample()
   {
      Builder b = new Builder("TWR-01", "Tower block demo", LocalDateTime.of(2027, 1, 4, 8, 0));
      UserDefinedField boq = b.udf(9001, "BoQ Item", DataType.STRING);
      UserDefinedField quantity = b.udf(9002, "Planned Quantity", DataType.NUMERIC);
      ActivityCode tower = b.code(801, "Tower", "A", "B");
      ActivityCode floor = b.code(802, "Floor", "GF", "F1", "F2");

      Task sub = b.wbs(null, 5001, "SUB", "Substructure");
      Task exc = b.wbs(sub, 5002, "EXC", "Excavation");
      Task fnd = b.wbs(sub, 5003, "FDN", "Foundations");
      Task sup = b.wbs(null, 5004, "SUP", "Superstructure");

      Task start = b.activity(sub, 6000, "A1000", "Site handover", 0, ActivityType.START_MILESTONE);
      Task excA = b.activity(exc, 6001, "A1010", "Excavation Tower A", 6, ActivityType.TASK_DEPENDENT);
      Task excB = b.activity(exc, 6002, "A1020", "Excavation Tower B", 6, ActivityType.TASK_DEPENDENT);
      Task pccA = b.activity(fnd, 6003, "A1030", "PCC Tower A", 3, ActivityType.TASK_DEPENDENT);
      Task raftA = b.activity(fnd, 6004, "A1040", "Raft Tower A", 8, ActivityType.TASK_DEPENDENT);
      Task raftB = b.activity(fnd, 6005, "A1050", "Raft Tower B", 8, ActivityType.RESOURCE_DEPENDENT);
      Task gfA = b.activity(sup, 6006, "A1060", "Ground floor slab Tower A", 10, ActivityType.TASK_DEPENDENT);
      Task f1A = b.activity(sup, 6007, "A1070", "First floor slab Tower A", 10, ActivityType.TASK_DEPENDENT);
      Task f2A = b.activity(sup, 6008, "A1080", "Second floor slab Tower A", 10, ActivityType.TASK_DEPENDENT);
      Task gfB = b.activity(sup, 6009, "A1090", "Ground floor slab Tower B", 10, ActivityType.TASK_DEPENDENT);
      Task done = b.activity(sup, 6010, "A1100", "Structure complete", 0, ActivityType.FINISH_MILESTONE);

      b.assign(excA, tower, "A");
      b.assign(excB, tower, "B");
      b.assign(pccA, tower, "A");
      b.assign(raftA, tower, "A");
      b.assign(raftB, tower, "B");
      b.assign(gfA, tower, "A");
      b.assign(gfA, floor, "GF");
      b.assign(f1A, tower, "A");
      b.assign(f1A, floor, "F1");
      b.assign(f2A, tower, "A");
      b.assign(f2A, floor, "F2");
      b.assign(gfB, tower, "B");
      b.assign(gfB, floor, "GF");

      excA.set(boq, "2.1 Earthwork excavation upto 1.5 m");
      excA.set(quantity, Double.valueOf(1250.5));
      excB.set(boq, "2.1 Earthwork excavation upto 1.5 m");
      excB.set(quantity, Double.valueOf(980));
      raftA.set(boq, "4.2 RCC M30 in raft");
      raftA.set(quantity, Double.valueOf(420));

      b.link(start, excA, RelationType.FINISH_START, 0);
      b.link(excA, excB, RelationType.START_START, 2);
      b.link(excA, pccA, RelationType.FINISH_START, 0);
      b.link(pccA, raftA, RelationType.FINISH_START, 0);
      b.link(excB, raftB, RelationType.FINISH_START, 0);
      b.link(raftA, raftB, RelationType.FINISH_FINISH, 1);
      b.link(raftA, gfA, RelationType.FINISH_START, 0);
      b.link(gfA, f1A, RelationType.FINISH_START, 0);
      b.link(f1A, f2A, RelationType.FINISH_START, 0);
      b.link(raftB, gfB, RelationType.FINISH_START, 0);
      b.link(gfA, gfB, RelationType.START_START, 3);
      b.link(f2A, done, RelationType.FINISH_START, 0);
      b.link(gfB, done, RelationType.FINISH_START, 0);

      excA.setPercentCompleteType(PercentCompleteType.PHYSICAL);
      excA.setActualStart(LocalDateTime.of(2027, 1, 4, 8, 0));
      excA.setPhysicalPercentComplete(Double.valueOf(40));
      excA.setActualDuration(Duration.getInstance(16, TimeUnit.HOURS));
      excA.setRemainingDuration(Duration.getInstance(32, TimeUnit.HOURS));
      gfB.setConstraintType(ConstraintType.START_NO_EARLIER_THAN);
      gfB.setConstraintDate(LocalDateTime.of(2027, 3, 1, 8, 0));
      try
      {
         new PrimaveraScheduler().schedule(b.file, b.start.plusDays(2));
      }
      catch (CpmException ex)
      {
         throw new IllegalStateException(ex);
      }
      return b.file;
   }

   /** A plain schedule of {@code activities} activities in chains of ten under 100 WBS nodes, with codes and UDFs. */
   static ProjectFile large(int activities)
   {
      return large(activities, new ProjectFile(), 4321);
   }

   /** A large schedule in the same context as {@code other}, so MPXJ writes both into one multi-project file. */
   static ProjectFile large(int activities, ProjectFile other, int projectId)
   {
      Builder b = new Builder(new ProjectFile(other.getProjectContext()), projectId, "BIG", "Large schedule", LocalDateTime.of(2027, 1, 4, 8, 0));
      UserDefinedField note = b.udf(9001, "BoQ Item", DataType.STRING);
      ActivityCode tower = b.code(801, "Tower", "A", "B", "C", "D", "E");
      List<Task> wbs = new ArrayList<>();
      for (int i = 0; i < 100; i++)
      {
         wbs.add(b.wbs(null, 1_000_000 + i, "W" + i, "Work package " + i));
      }
      Task previous = null;
      String[] towers = { "A", "B", "C", "D", "E" };
      for (int i = 0; i < activities; i++)
      {
         Task task = b.activity(wbs.get(i % 100), 10 + i, String.format("A%06d", i * 10), "Activity " + i, 1 + i % 5, ActivityType.TASK_DEPENDENT);
         b.assign(task, tower, towers[i % 5]);
         task.set(note, "Item " + (i % 300));
         if (previous != null && i % 10 != 0)
         {
            b.link(previous, task, i % 3 == 0 ? RelationType.START_START : RelationType.FINISH_START, i % 3 == 0 ? 1 : 0);
         }
         previous = task;
      }
      return b.file;
   }

   private static final class Builder
   {
      Builder(String code, String name, LocalDateTime start)
      {
         this(new ProjectFile(), 4321, code, name, start);
      }

      Builder(ProjectFile file, int projectId, String code, String name, LocalDateTime start)
      {
         this.file = file;
         ProjectProperties properties = file.getProjectProperties();
         properties.setUniqueID(Integer.valueOf(projectId));
         properties.setProjectID(code);
         properties.setName(name);
         properties.setStartDate(start);
         properties.setCurrentDate(start); // the XER header date, so regenerated files are identical
         properties.setStatusDate(start.plusDays(2));
         properties.setCurrencyCode("INR");
         properties.setMinutesPerDay(Integer.valueOf(480));
         properties.setMinutesPerWeek(Integer.valueOf(480 * 6));
         properties.setDaysPerMonth(Integer.valueOf(26));
         properties.setRelationshipLagCalendar(RelationshipLagCalendar.PREDECESSOR);

         calendar = file.addCalendar();
         calendar.setUniqueID(Integer.valueOf(97));
         calendar.setName("Six day week");
         calendar.setCalendarMinutesPerDay(Integer.valueOf(480));
         calendar.setCalendarMinutesPerWeek(Integer.valueOf(480 * 6));
         for (DayOfWeek day : DayOfWeek.values())
         {
            boolean working = day != DayOfWeek.SUNDAY;
            calendar.setWorkingDay(day, working);
            ProjectCalendarHours hours = calendar.addCalendarHours(day);
            if (working)
            {
               hours.add(new LocalTimeRange(LocalTime.of(8, 0), LocalTime.of(12, 0)));
               hours.add(new LocalTimeRange(LocalTime.of(13, 0), LocalTime.of(17, 0)));
            }
         }
         calendar.addCalendarException(LocalDate.of(2027, 1, 26)).setName("Republic Day");
         file.setDefaultCalendar(calendar);
         this.start = start;
      }

      UserDefinedField udf(int id, String name, DataType type)
      {
         UserDefinedField field = new UserDefinedField.Builder(file).uniqueID(Integer.valueOf(id)).fieldTypeClass(FieldTypeClass.TASK).externalName(name).internalName(name).dataType(type).build();
         file.getUserDefinedFields().add(field);
         return field;
      }

      ActivityCode code(int id, String name, String... values)
      {
         ActivityCode code = new ActivityCode.Builder(file).uniqueID(Integer.valueOf(id)).scope(ActivityCodeScope.PROJECT).scopeProjectUniqueID(file.getProjectProperties().getUniqueID()).name(name).sequenceNumber(Integer.valueOf(id)).build();
         int seq = 0;
         for (String value : values)
         {
            seq++;
            code.addValue(new ActivityCodeValue.Builder(file).activityCode(code).uniqueID(Integer.valueOf(id * 100 + seq)).sequenceNumber(Integer.valueOf(seq)).name(value).description(name + " " + value).build());
         }
         file.getActivityCodes().add(code);
         return code;
      }

      Task wbs(Task parent, int id, String code, String name)
      {
         Task task = parent == null ? file.addTask() : parent.addTask();
         task.setUniqueID(Integer.valueOf(id));
         task.setWBS(code);
         task.setName(name);
         task.setSummary(true);
         return task;
      }

      Task activity(Task wbs, int id, String activityId, String name, int days, ActivityType type)
      {
         Task task = wbs.addTask();
         task.setUniqueID(Integer.valueOf(id));
         task.setActivityID(activityId);
         task.setName(name);
         task.setActivityType(type);
         task.setMilestone(type == ActivityType.START_MILESTONE || type == ActivityType.FINISH_MILESTONE);
         task.setCalendar(calendar);
         task.setDuration(Duration.getInstance(days * 8, TimeUnit.HOURS));
         task.setPlannedDuration(Duration.getInstance(days * 8, TimeUnit.HOURS));
         task.setRemainingDuration(Duration.getInstance(days * 8, TimeUnit.HOURS));
         task.setActualDuration(Duration.getInstance(0, TimeUnit.HOURS));
         LocalDateTime finish = days == 0 ? start : calendar.getDate(start, Duration.getInstance(days * 8, TimeUnit.HOURS));
         task.setStart(start);
         task.setFinish(finish);
         task.setPlannedStart(start);
         task.setPlannedFinish(finish);
         task.setPercentCompleteType(PercentCompleteType.DURATION);
         task.setConstraintType(ConstraintType.AS_SOON_AS_POSSIBLE);
         return task;
      }

      void assign(Task task, ActivityCode code, String value)
      {
         task.addActivityCodeValue(code.getValues().stream().filter(v -> v.getName().equals(value)).findFirst().orElseThrow());
      }

      void link(Task predecessor, Task successor, RelationType type, int lagDays)
      {
         successor.addPredecessor(new Relation.Builder().predecessorTask(predecessor).type(type).lag(Duration.getInstance(lagDays * 8, TimeUnit.HOURS)));
      }

      final ProjectFile file;
      final ProjectCalendar calendar;
      final LocalDateTime start;
   }
}
