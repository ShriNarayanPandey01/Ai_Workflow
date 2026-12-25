package com.example.aiworkflow.customnode.persistence;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CustomNodeRepository extends JpaRepository<CustomNodeEntity, UUID> {

    @Query("""
            SELECT c FROM CustomNodeEntity c
            WHERE c.projectId = :projectId
               OR (c.workspaceId = :workspaceId AND c.visibility = 'WORKSPACE')
               OR c.visibility = 'PUBLIC_CATALOG'
            ORDER BY c.updatedAt DESC
            """)
    List<CustomNodeEntity> findVisibleForProject(
            @Param("projectId") UUID projectId,
            @Param("workspaceId") UUID workspaceId);

    Optional<CustomNodeEntity> findByIdAndProjectId(UUID id, UUID projectId);

    boolean existsByProjectIdAndNodeType(UUID projectId, String nodeType);
}
