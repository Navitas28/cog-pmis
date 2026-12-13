package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The pipeline from file bytes to ScheduleDocument JSON, on real files. */
class SchedulePipelineTest
{
   private final SchedulePipeline pipeline = new SchedulePipeline();

   private JsonNode convert(byte[] bytes, String name) throws Exception
   {
      Pipeline.Result result = pipeline.convert(bytes, new Pipeline.Request(name, Pipeline.Output.SCHEDULE_DOCUMENT));
      assertEquals("application/json; charset=utf-8", result.contentType());
      return Contract.assertValid(result.body());
   }

   @Test void msProjectSampleKeepsItsTasksLinksCalendarsAndBaseline() throws Exception
   {
      JsonNode doc = convert(Samples.projectMpp(), "project.mpp");
      assertEquals(1, doc.get("version").asInt());
      assertEquals("mpp", doc.at("/source/format").asText());
      assertEquals("project.mpp", doc.at("/source/fileName").asText());
      assertEquals(1, doc.get("projects").size());
      JsonNode project = doc.get("projects").get(0);
      assertEquals("MPP as per BoQ", project.get("name").asText());
      // MPXJ reads 167 tasks: the project summary task (UID 0, outline level 0) and 166 real ones. The project
      // summary task is the project itself, so it is not an activity.
      assertEquals(166, project.get("activities").size());
      assertEquals(126, project.get("relationships").size());
      assertEquals(3, project.get("calendars").size());
      assertEquals(1, project.get("baselines").size());
      JsonNode baseline = project.get("baselines").get(0);
      assertEquals(0, baseline.get("index").asInt());
      assertEquals(166, baseline.get("activities").size());
      assertEquals(0, project.get("wbs").size());
   }

   @Test void msProjectOutlineComesThroughAsParentsAndOutlineNumbers() throws Exception
   {
      JsonNode project = convert(Samples.projectMpp(), "project.mpp").get("projects").get(0);
      JsonNode flora = find(project.get("activities"), "1");
      assertEquals("Flora", flora.get("name").asText());
      assertTrue(flora.get("summary").asBoolean());
      assertEquals(1, flora.get("outlineLevel").asInt());
      assertFalse(flora.has("parentId"), "top level tasks hang under the project, not under the project summary task");

      JsonNode leaf = find(project.get("activities"), "4");
      assertEquals("upto 1.5 m depth", leaf.get("name").asText());
      assertEquals("3", leaf.get("parentId").asText());
      assertEquals("1.1.1.1.1", leaf.get("outlineNumber").asText());
      assertEquals(5, leaf.get("outlineLevel").asInt());
      assertFalse(leaf.get("summary").asBoolean());
      assertEquals("2026-12-11T08:00:00", leaf.get("start").asText());
      assertEquals("2026-12-28T17:00:00", leaf.get("finish").asText());
      assertEquals(96.0, leaf.get("durationHours").asDouble(), 1e-9); // 12 days of 8 hours

      JsonNode link = project.get("relationships").get(0);
      assertEquals("4", link.get("predecessorId").asText());
      assertEquals("5", link.get("successorId").asText());
      assertEquals("FS", link.get("type").asText());
      assertEquals(0.0, link.get("lagHours").asDouble());
   }

   @Test void msProjectCalendarIsAFiveDayWeekOfEightHours() throws Exception
   {
      JsonNode project = convert(Samples.projectMpp(), "project.mpp").get("projects").get(0);
      JsonNode standard = find(project.get("calendars"), project.get("defaultCalendarId").asText());
      assertEquals("Standard", standard.get("name").asText());
      assertEquals(8.0, standard.get("hoursPerDay").asDouble());
      List<String> working = new ArrayList<>();
      for (JsonNode day : standard.get("week"))
      {
         if (!day.get("hours").isEmpty())
         {
            working.add(day.get("day").asText());
         }
      }
      assertEquals(List.of("monday", "tuesday", "wednesday", "thursday", "friday"), working);
      JsonNode monday = standard.get("week").get(0);
      assertEquals("08:00", monday.at("/hours/0/from").asText());
      assertEquals("17:00", monday.at("/hours/1/to").asText());
   }

   @Test void msProjectXmlAndMpxGiveTheSameScheduleAsTheMpp() throws Exception
   {
      Pipeline.Result mspdi = pipeline.convert(Samples.projectMpp(), new Pipeline.Request("project.mpp", Pipeline.Output.MSPDI));
      assertEquals("application/xml; charset=utf-8", mspdi.contentType());
      JsonNode fromXml = convert(mspdi.body(), "project.xml");
      assertEquals("mspdi", fromXml.at("/source/format").asText());
      assertEquals(166, fromXml.at("/projects/0/activities").size());
      assertEquals(126, fromXml.at("/projects/0/relationships").size());

      java.io.ByteArrayOutputStream mpx = new java.io.ByteArrayOutputStream();
      new org.mpxj.mpx.MPXWriter().write(new ScheduleConverter().read(Samples.projectMpp()).projects().get(0), mpx);
      JsonNode fromMpx = convert(mpx.toByteArray(), "project.mpx");
      assertEquals("mpx", fromMpx.at("/source/format").asText());
      assertEquals(166, fromMpx.at("/projects/0/activities").size());
      assertEquals(126, fromMpx.at("/projects/0/relationships").size());
   }

   @Test void everyProjectOfAMultiProjectXerComesThrough() throws Exception
   {
      org.mpxj.ProjectFile first = P6Samples.sample();
      org.mpxj.ProjectFile second = P6Samples.large(30, first, 4322);
      java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
      new org.mpxj.primavera.PrimaveraXERFileWriter().write(new java.util.ArrayList<>(List.of(first, second)), out);
      JsonNode doc = convert(out.toByteArray(), "two.xer");
      assertEquals(2, doc.get("projects").size());
      assertEquals("TWR-01", doc.at("/projects/0/code").asText());
      assertEquals("BIG", doc.at("/projects/1/code").asText());
      assertEquals(30, doc.at("/projects/1/activities").size());
      assertTrue(!doc.at("/projects/0/id").asText().equals(doc.at("/projects/1/id").asText()));
   }

   static JsonNode find(JsonNode list, String id)
   {
      for (JsonNode item : list)
      {
         if (item.get("id").asText().equals(id))
         {
            return item;
         }
      }
      throw new AssertionError("No item with id " + id);
   }
}
