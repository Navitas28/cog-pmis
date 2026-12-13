package com.cognecto.pmis.converter;

import static com.cognecto.pmis.converter.SchedulePipelineTest.find;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Primavera P6 files, XER and PMXML: what P6 users rely on comes through. */
class P6ConversionTest
{
   private final SchedulePipeline pipeline = new SchedulePipeline();

   private JsonNode convert(String resource) throws Exception
   {
      Pipeline.Result result = pipeline.convert(Samples.resource(resource), new Pipeline.Request(resource, Pipeline.Output.SCHEDULE_DOCUMENT));
      return Contract.assertValid(result.body());
   }

   private static JsonNode byActivityId(JsonNode project, String activityId)
   {
      for (JsonNode a : project.get("activities"))
      {
         if (activityId.equals(a.path("activityId").asText(null)))
         {
            return a;
         }
      }
      throw new AssertionError("No activity " + activityId);
   }

   @ParameterizedTest @ValueSource(strings = { "p6/p6-sample.xer", "p6/p6-sample.pmxml" })
   void keepsProjectWbsAndActivityIds(String resource) throws Exception
   {
      JsonNode doc = convert(resource);
      assertEquals(resource.endsWith(".xer") ? "xer" : "pmxml", doc.at("/source/format").asText());
      assertEquals("Primavera P6", doc.at("/source/application").asText());
      JsonNode project = doc.get("projects").get(0);
      assertEquals("TWR-01", project.get("code").asText());
      assertEquals("Tower block demo", project.get("name").asText());
      assertEquals(11, project.get("activities").size(), "WBS elements are not activities");
      assertEquals(4, project.get("wbs").size(), "the XER project node is the project, not a WBS node");
      assertFalse(find(project.get("wbs"), "5001").has("parentId"));
      assertEquals("SUB", find(project.get("wbs"), "5001").get("code").asText());
      JsonNode excavation = find(project.get("wbs"), "5002");
      assertEquals("Excavation", excavation.get("name").asText());
      assertEquals("5001", excavation.get("parentId").asText());
      assertEquals("EXC", excavation.get("code").asText());
      assertEquals("TWR-01.SUB.EXC", excavation.get("path").asText());

      JsonNode excA = byActivityId(project, "A1010");
      assertEquals("Excavation Tower A", excA.get("name").asText());
      assertEquals("5002", excA.get("wbsId").asText());
      assertFalse(excA.has("parentId"));
      assertEquals("task", excA.get("type").asText());
      assertEquals(48.0, excA.get("durationHours").asDouble(), 1e-9);
      assertEquals("physical", excA.get("percentCompleteType").asText());
      assertEquals(40.0, excA.get("percentComplete").asDouble(), 1e-9);
      assertEquals("resource_dependent", byActivityId(project, "A1050").get("type").asText());
      JsonNode handover = byActivityId(project, "A1000");
      assertTrue(handover.get("milestone").asBoolean());
      assertEquals("start_milestone", handover.get("type").asText());
      JsonNode gfB = byActivityId(project, "A1090");
      assertEquals("start_no_earlier_than", gfB.at("/constraint/type").asText());
      assertEquals("2027-03-01T08:00:00", gfB.at("/constraint/date").asText());
   }

   @ParameterizedTest @ValueSource(strings = { "p6/p6-sample.xer", "p6/p6-sample.pmxml" })
   void keepsActivityCodesAndTheirAssignments(String resource) throws Exception
   {
      JsonNode project = convert(resource).get("projects").get(0);
      Map<String, JsonNode> types = new HashMap<>();
      project.get("activityCodes").forEach(t -> types.put(t.get("name").asText(), t));
      assertEquals(List.of("A", "B"), codes(types.get("Tower")));
      assertEquals(List.of("GF", "F1", "F2"), codes(types.get("Floor")));
      assertEquals("project", types.get("Tower").get("scope").asText());

      JsonNode f1A = byActivityId(project, "A1070");
      Map<String, String> assigned = new HashMap<>();
      for (JsonNode c : f1A.get("codes"))
      {
         JsonNode type = find(project.get("activityCodes"), c.get("typeId").asText());
         assigned.put(type.get("name").asText(), find(type.get("values"), c.get("valueId").asText()).get("code").asText());
      }
      assertEquals(Map.of("Tower", "A", "Floor", "F1"), assigned);
   }

   @ParameterizedTest @ValueSource(strings = { "p6/p6-sample.xer", "p6/p6-sample.pmxml" })
   void keepsUdfsWithTheirTypes(String resource) throws Exception
   {
      JsonNode project = convert(resource).get("projects").get(0);
      Map<String, JsonNode> udfs = new HashMap<>();
      project.get("udfDefinitions").forEach(u -> udfs.put(u.get("name").asText(), u));
      assertEquals("text", udfs.get("BoQ Item").get("dataType").asText());
      assertEquals("number", udfs.get("Planned Quantity").get("dataType").asText());
      assertEquals("activity", udfs.get("BoQ Item").get("subject").asText());

      JsonNode excA = byActivityId(project, "A1010");
      Map<String, JsonNode> values = new HashMap<>();
      excA.get("udfs").forEach(v -> values.put(v.get("udfId").asText(), v.get("value")));
      assertEquals("2.1 Earthwork excavation upto 1.5 m", values.get(udfs.get("BoQ Item").get("id").asText()).asText());
      assertEquals(1250.5, values.get(udfs.get("Planned Quantity").get("id").asText()).asDouble(), 1e-9);
      assertFalse(byActivityId(project, "A1000").has("udfs"), "an activity with no UDF values has none");
   }

   @ParameterizedTest @ValueSource(strings = { "p6/p6-sample.xer", "p6/p6-sample.pmxml" })
   void keepsLinkTypesAndLagsInHours(String resource) throws Exception
   {
      JsonNode project = convert(resource).get("projects").get(0);
      assertEquals(13, project.get("relationships").size());
      JsonNode ss = link(project, "A1010", "A1020");
      assertEquals("SS", ss.get("type").asText());
      assertEquals(16.0, ss.get("lagHours").asDouble(), 1e-9);
      assertEquals("predecessor", ss.get("lagCalendar").asText());
      JsonNode ff = link(project, "A1040", "A1050");
      assertEquals("FF", ff.get("type").asText());
      assertEquals(8.0, ff.get("lagHours").asDouble(), 1e-9);
      assertEquals("FS", link(project, "A1030", "A1040").get("type").asText());
   }

   @ParameterizedTest @ValueSource(strings = { "p6/p6-sample.xer", "p6/p6-sample.pmxml" })
   void keepsTheSixDayCalendarAndItsHoliday(String resource) throws Exception
   {
      JsonNode project = convert(resource).get("projects").get(0);
      JsonNode calendar = find(project.get("calendars"), byActivityId(project, "A1010").get("calendarId").asText());
      assertEquals("Six day week", calendar.get("name").asText());
      assertEquals(8.0, calendar.get("hoursPerDay").asDouble(), 1e-9);
      int working = 0;
      for (JsonNode day : calendar.get("week"))
      {
         working += day.get("hours").isEmpty() ? 0 : 1;
      }
      assertEquals(6, working);
      boolean republicDay = false;
      for (JsonNode e : calendar.get("exceptions"))
      {
         republicDay |= e.get("from").asText().equals("2027-01-26") && !e.get("working").asBoolean();
      }
      assertTrue(republicDay, calendar.toString());
   }

   @ParameterizedTest @ValueSource(strings = { "mpxj/percent-complete-8.4.xer", "mpxj/percent-complete-8.4.pmxml" })
   void readsRealP6ExportsFromMpxjTestData(String resource) throws Exception
   {
      JsonNode project = convert(resource).get("projects").get(0);
      assertEquals(12, project.get("activities").size());
      JsonNode first = byActivityId(project, "A1000");
      assertEquals("Duration 0%", first.get("name").asText());
      assertEquals("EC00640", project.get("code").asText());
      assertEquals(0, project.get("wbs").size(), "the only WBS element is the project node");
   }

   private static List<String> codes(JsonNode type)
   {
      return java.util.stream.StreamSupport.stream(type.get("values").spliterator(), false).map(v -> v.get("code").asText()).toList();
   }

   private static JsonNode link(JsonNode project, String from, String to)
   {
      String fromId = byActivityId(project, from).get("id").asText();
      String toId = byActivityId(project, to).get("id").asText();
      for (JsonNode r : project.get("relationships"))
      {
         if (r.get("predecessorId").asText().equals(fromId) && r.get("successorId").asText().equals(toId))
         {
            return r;
         }
      }
      throw new AssertionError("No link " + from + " -> " + to);
   }
}
